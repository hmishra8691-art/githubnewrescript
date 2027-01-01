---
id: mobile-and-uploads
title: Surveys on phones, and uploading images
category: studio
keywords: mobile, phone, iphone, android, tablet, responsive, small screen, scale on mobile, matrix on mobile, grid on phone, upload failed, image upload, photo upload, upload not working, CORS, assets
related: test-and-preview, question-types, branding
---
## What it does
A survey built on a desktop is redrawn for the screen it is opened on. You do not design a separate phone version; the respondent app applies these rules:

- **Numbered scales** (Likelihood, NPS). If every point fits on one line, the scale is horizontal, with its two end labels under its two ends. If it does not fit, it is drawn **one point per row**, in the order you set, with each label beside its value. It is never wrapped onto several lines. A point with no label of its own shows its number only.
- **Grids** (single, multi, Likert, rating). On a phone each row becomes a card listing its options. Answers are stored against the same rows as on a desktop.
- **Semantic differential.** Each pair becomes a card: the two poles above, the points in one line beneath, numbered.
- **Touch.** Buttons, options and fields are at least 44 pixels high on touch screens. Text fields use 16-pixel text so an iPhone does not zoom the page.
- **Long words and long translations** wrap inside the question.

## How to check a survey before you field it
1. Click **Preview** and choose Mobile in the preview's device bar for a quick look.
2. Click **Test Survey** and open the test link on a real phone. The preview narrows a frame; a phone also has a keyboard, a camera and its own browser.
3. In **Intelligent Mode** you can ask "will this survey work on mobile?". The answer is built from a check the platform runs on your survey (for example: a grid of 12 rows × 5 points becomes 12 cards; a question with a 640-pixel-wide image in its text will be cut off). Intelligent Mode can change the survey for you. It cannot test on a device and will not say that it has.

## Uploading images
Images you upload in **Assets**, and files respondents upload in a survey, go from the browser straight to storage.

- While a file uploads you see a progress line; when it is stored the Assets panel says so and shows its tile, and a respondent sees "✓ Uploaded" on the file's row.
- If an upload fails, the reason stays on screen with **Try again**, which resends the same file.
- The same file is not stored twice.
- A file whose contents are not an image is refused on an image upload, whatever its name.

## If uploads fail for everyone
When every upload fails — most often right after the product's web address has changed — the storage bucket is refusing browsers on the new address. Files of 4 MB or less still upload (the platform carries them); larger ones fail with a message that names the setting. An administrator fixes it by adding the Studio's and the survey's addresses to the bucket's **CORS policy** in the storage provider's console. See `docs/MEDIA-STORAGE.md`.

## Limits
- A semantic differential with more than seven points is cramped on a small phone.
- A very large grid is long on a phone: 12 rows × 5 points is 12 cards. Consider splitting it.
- Respondent files over 4 MB need the storage policy above to be correct.
