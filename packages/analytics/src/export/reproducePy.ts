/**
 * reproduce.py as shipped in every reproducible export (M8). Kept as a string so the package has no file to locate at
 * run time; `reproducible.test.ts` writes it out and runs it with python3 against real exports.
 */
export const REPRODUCE_PY = String.raw`#!/usr/bin/env python3
"""Recompute an exported Rescript analysis from data.csv and compare it with what the tool showed.

Reads spec.json (what to compute), data.csv, codebook.json and expected.json from the folder this file is in.
Uses pandas, scipy and statsmodels only. Prints one line per number, PASS or FAIL, and exits 1 on any failure,
2 when nothing could be recomputed. This file is the same in every export.
"""
import json, math, os, sys, warnings

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as f:
        return json.load(f)


def main():
    try:
        import numpy as np
        import pandas as pd
        from scipy import stats
    except ImportError as e:
        print("Missing a library (%s). Run: pip install pandas scipy statsmodels" % e)
        return 3
    warnings.filterwarnings("ignore")
    spec, expected, codebook = load("spec.json"), load("expected.json"), load("codebook.json")
    data = pd.read_csv(os.path.join(HERE, "data.csv"), dtype=str, keep_default_na=False)
    print("data.csv: %d cases, columns: %s" % (len(data), ", ".join(c for c in data.columns if c != "case")))

    def num(name):
        return pd.to_numeric(data[name].replace("", np.nan), errors="coerce")

    def cat(name):
        return data[name].replace("", np.nan)

    def codes(name):
        return [str(c["code"]) for c in codebook[name]["categories"]]

    def design(terms):
        cols = {}
        for i, t in enumerate(terms):
            if "code" in t:
                c = cat(t["variable"])
                cols["x%d" % i] = (c == str(t["code"])).astype(float).where(c.notna())
            else:
                cols["x%d" % i] = num(t["variable"])
        return pd.DataFrame(cols)

    def groups(outcome, group):
        y, g = num(outcome), cat(group)
        out = []
        for c in codes(group):
            v = y[(g == c) & y.notna()].to_numpy(dtype=float)
            if len(v) >= 2:
                out.append(v)
        return out

    def run(r):
        do = r["do"]
        if do == "describe":
            v = num(r["variable"]).dropna()
            return {"n": float(len(v)), "mean": float(v.mean()), "sd": float(v.std(ddof=1))}
        if do == "frequencies":
            c = cat(r["variable"])
            return {"count:%s" % k: float((c == k).sum()) for k in codes(r["variable"])}
        if do in ("t_welch", "t_independent"):
            a, b = groups(r["outcome"], r["group"])[:2]
            t = stats.ttest_ind(a, b, equal_var=(do == "t_independent"))
            return {"statistic": float(t.statistic), "p": float(t.pvalue)}
        if do == "anova":
            t = stats.f_oneway(*groups(r["outcome"], r["group"]))
            return {"statistic": float(t.statistic), "p": float(t.pvalue)}
        if do == "kruskal":
            t = stats.kruskal(*groups(r["outcome"], r["group"]))
            return {"statistic": float(t.statistic), "p": float(t.pvalue)}
        if do == "mann_whitney":
            a, b = groups(r["outcome"], r["group"])[:2]
            t = stats.mannwhitneyu(a, b, alternative="two-sided", use_continuity=False, method="asymptotic")
            u1 = float(t.statistic)
            return {"statistic": min(u1, len(a) * len(b) - u1), "p": float(t.pvalue)}
        if do in ("chi_square", "crosstab"):
            rv, cv = (r["outcome"], r["group"]) if do == "chi_square" else (r["row"], r["column"])
            a, b = cat(rv), cat(cv)
            ok = a.notna() & b.notna()
            table = np.array([[int(((a == x) & (b == y) & ok).sum()) for y in codes(cv)] for x in codes(rv)])
            out = {"n:%s:%s" % (x, y): float(table[i][j]) for i, x in enumerate(codes(rv)) for j, y in enumerate(codes(cv))}
            t = table[table.sum(axis=1) > 0][:, table.sum(axis=0) > 0]
            chi2, p, dof, _ = stats.chi2_contingency(t, correction=False)
            out.update({"statistic": float(chi2), "chi2": float(chi2), "p": float(p), "df": float(dof)})
            return out
        if do == "correlation":
            a, b = num(r["a"]), num(r["b"])
            ok = a.notna() & b.notna()
            f = stats.pearsonr if r["method"] == "pearson" else stats.spearmanr
            t = f(a[ok].to_numpy(dtype=float), b[ok].to_numpy(dtype=float))
            return {"r": float(t[0]), "p": float(t[1])}
        import statsmodels.api as sm
        X = design(r["terms"])
        if do == "ols":
            y = num(r["outcome"])
            ok = y.notna() & X.notna().all(axis=1)
            m = sm.OLS(y[ok].to_numpy(dtype=float), sm.add_constant(X[ok].to_numpy(dtype=float), has_constant="add")).fit()
            out = {"f": float(m.fvalue), "r2": float(m.rsquared), "n": float(ok.sum())}
            for i in range(len(m.params)):
                out["b:%d" % i], out["se:%d" % i] = float(m.params[i]), float(m.bse[i])
            return out
        if do == "logit":
            c = cat(r["outcome"])
            y = (c == str(r["target"])).astype(float).where(c.notna())
            ok = y.notna() & X.notna().all(axis=1)
            m = sm.Logit(y[ok].to_numpy(dtype=float), sm.add_constant(X[ok].to_numpy(dtype=float), has_constant="add")).fit(disp=False, maxiter=200, tol=1e-12)
            out = {"lr": float(m.llr), "n": float(ok.sum())}
            for i in range(len(m.params)):
                out["b:%d" % i], out["se:%d" % i] = float(m.params[i]), float(m.bse[i])
            return out
        if do == "ordinal":
            from statsmodels.miscmodels.ordinal_model import OrderedModel
            c = cat(r["outcome"])
            levels = [str(v) for v in r["levels"]]
            y = c.map({v: i for i, v in enumerate(levels)})
            ok = y.notna() & X.notna().all(axis=1)
            yy = y[ok].to_numpy(dtype=int)
            used = sorted(set(yy.tolist()))
            yy = np.array([used.index(v) for v in yy])
            m = OrderedModel(yy, X[ok].to_numpy(dtype=float), distr="logit").fit(method="bfgs", disp=False, maxiter=5000)
            k = X.shape[1]
            counts = np.bincount(yy)
            ll0 = float((counts * np.log(counts / counts.sum())).sum())
            out = {"lr": float(2 * (m.llf - ll0)), "n": float(ok.sum())}
            for i in range(k):
                out["b:%d" % i], out["se:%d" % i] = float(m.params[i]), float(m.bse[i])
            return out
        raise ValueError("unknown recipe: %s" % do)

    checks = {c["id"]: c for c in expected.get("checks", [])}
    if not spec.get("checks"):
        print("\nNothing was recomputed: this analysis is not one the script covers.")
        for n in expected.get("notes", []):
            print("  - " + n)
        return 2
    results, failed = {}, 0
    for c in spec["checks"]:
        e = checks[c["id"]]
        try:
            if c["recipe"] not in results:
                results[c["recipe"]] = run(spec["recipes"][c["recipe"]])
            got = results[c["recipe"]][c["key"]]
            tol = e["tolerance"] * max(1.0, abs(e["expected"])) if e.get("relative") else e["tolerance"]
            ok = math.isfinite(got) and abs(got - e["expected"]) <= tol
            print("%s  %-70s tool %.10g  recomputed %.10g" % ("PASS" if ok else "FAIL", e["what"][:70], e["expected"], got))
        except Exception as ex:  # a failure to compute is a failure to reproduce
            ok = False
            print("FAIL  %-70s could not be recomputed: %s" % (e["what"][:70], ex))
        failed += 0 if ok else 1
    total = len(spec["checks"])
    print("\n%d of %d numbers reproduced." % (total - failed, total))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
`;
