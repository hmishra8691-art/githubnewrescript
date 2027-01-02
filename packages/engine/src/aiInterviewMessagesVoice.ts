/**
 * THE PARTICIPANT PAGE'S LABELS FOR TWO TRANSCRIPTS AND THE MODERATOR'S VOICE (2027-01-01), in the 20 built-in
 * languages: stopping the voice and hearing a question again, the answer that has not been sent yet, its English
 * reading, the language the respondent is speaking, and what the page says when something could not be read or
 * sent. Kept apart from the older catalogs so a language pack made before them still type-checks; a missing
 * language or key falls back to the study's translated `ui` labels, then to English.
 */
export const INTERVIEW_VOICE_KEYS = ["stopVoice", "listenAgain", "answerWhenReady", "notSentYet", "inEnglish", "englishFailed", "editWords", "speakingIn", "detectLanguage", "partMissed", "keptForYou", "restored"] as const;
export type InterviewVoiceKey = (typeof INTERVIEW_VOICE_KEYS)[number];
export type InterviewVoiceMessages = Record<InterviewVoiceKey, string>;

const m = (stopVoice: string, listenAgain: string, answerWhenReady: string, notSentYet: string, inEnglish: string, englishFailed: string, editWords: string, speakingIn: string, detectLanguage: string, partMissed: string, keptForYou: string, restored: string): InterviewVoiceMessages =>
  ({ stopVoice, listenAgain, answerWhenReady, notSentYet, inEnglish, englishFailed, editWords, speakingIn, detectLanguage, partMissed, keptForYou, restored });

const EN = m(
  "Stop the voice", "Listen again", "Answer when you are ready.", "Not sent yet", "In English",
  "The English version could not be made. Your own words are saved.", "Edit my words", "I am speaking in", "Detect automatically",
  "Part of what you said could not be turned into text. Please say it again or type it.",
  "Your answer could not be sent. It is in the box — press Send to try again.",
  "This answer had not been sent yet. Check it and press Send.",
);

const T: Record<string, InterviewVoiceMessages> = {
  en: EN,
  hi: m("आवाज़ रोकें", "फिर से सुनें", "जब आप तैयार हों तब जवाब दें।", "अभी भेजा नहीं गया", "अंग्रेज़ी में",
    "अंग्रेज़ी अनुवाद नहीं बन सका। आपके अपने शब्द सुरक्षित हैं।", "मेरे शब्द बदलें", "मैं इस भाषा में बोल रहा/रही हूँ", "अपने आप पहचानें",
    "आपकी कही कुछ बात टेक्स्ट में नहीं बदल सकी। कृपया उसे दोबारा बोलें या टाइप करें।",
    "आपका जवाब भेजा नहीं जा सका। वह बॉक्स में है — दोबारा कोशिश के लिए भेजें दबाएँ।",
    "यह जवाब अभी भेजा नहीं गया था। इसे देख लें और भेजें दबाएँ।"),
  mr: m("आवाज थांबवा", "पुन्हा ऐका", "तुम्ही तयार असाल तेव्हा उत्तर द्या.", "अजून पाठवलेले नाही", "इंग्रजीत",
    "इंग्रजी भाषांतर करता आले नाही. तुमचे स्वतःचे शब्द जतन केले आहेत.", "माझे शब्द बदला", "मी या भाषेत बोलत आहे", "आपोआप ओळखा",
    "तुम्ही बोललेल्यापैकी काही भाग मजकुरात बदलता आला नाही. कृपया तो पुन्हा सांगा किंवा टाइप करा.",
    "तुमचे उत्तर पाठवता आले नाही. ते चौकटीत आहे — पुन्हा प्रयत्न करण्यासाठी पाठवा दाबा.",
    "हे उत्तर अजून पाठवले गेले नव्हते. ते तपासा आणि पाठवा दाबा."),
  bn: m("কণ্ঠ থামান", "আবার শুনুন", "আপনি প্রস্তুত হলে উত্তর দিন।", "এখনও পাঠানো হয়নি", "ইংরেজিতে",
    "ইংরেজি অনুবাদ তৈরি করা যায়নি। আপনার নিজের কথাগুলো সংরক্ষিত আছে।", "আমার কথা সম্পাদনা করুন", "আমি এই ভাষায় বলছি", "স্বয়ংক্রিয়ভাবে শনাক্ত করুন",
    "আপনার বলা কথার কিছু অংশ লেখায় রূপান্তর করা যায়নি। অনুগ্রহ করে আবার বলুন বা টাইপ করুন।",
    "আপনার উত্তর পাঠানো যায়নি। সেটি বাক্সে আছে — আবার চেষ্টা করতে পাঠান চাপুন।",
    "এই উত্তরটি এখনও পাঠানো হয়নি। দেখে নিয়ে পাঠান চাপুন।"),
  ta: m("குரலை நிறுத்து", "மீண்டும் கேளுங்கள்", "நீங்கள் தயாரானதும் பதிலளியுங்கள்.", "இன்னும் அனுப்பப்படவில்லை", "ஆங்கிலத்தில்",
    "ஆங்கில மொழிபெயர்ப்பை உருவாக்க முடியவில்லை. உங்கள் சொந்த வார்த்தைகள் சேமிக்கப்பட்டுள்ளன.", "என் வார்த்தைகளைத் திருத்து", "நான் பேசும் மொழி", "தானாகக் கண்டறி",
    "நீங்கள் சொன்னதில் ஒரு பகுதியை உரையாக மாற்ற முடியவில்லை. அதை மீண்டும் சொல்லுங்கள் அல்லது தட்டச்சு செய்யுங்கள்.",
    "உங்கள் பதிலை அனுப்ப முடியவில்லை. அது பெட்டியில் உள்ளது — மீண்டும் முயற்சிக்க அனுப்பு என்பதை அழுத்துங்கள்.",
    "இந்தப் பதில் இன்னும் அனுப்பப்படவில்லை. சரிபார்த்து அனுப்பு என்பதை அழுத்துங்கள்."),
  te: m("స్వరాన్ని ఆపండి", "మళ్ళీ వినండి", "మీరు సిద్ధంగా ఉన్నప్పుడు సమాధానం ఇవ్వండి.", "ఇంకా పంపలేదు", "ఆంగ్లంలో",
    "ఆంగ్ల అనువాదం తయారు చేయలేకపోయాము. మీ స్వంత మాటలు భద్రంగా ఉన్నాయి.", "నా మాటలను సవరించు", "నేను మాట్లాడుతున్న భాష", "స్వయంచాలకంగా గుర్తించు",
    "మీరు చెప్పిన దానిలో కొంత భాగాన్ని వచనంగా మార్చలేకపోయాము. దయచేసి మళ్ళీ చెప్పండి లేదా టైప్ చేయండి.",
    "మీ సమాధానాన్ని పంపలేకపోయాము. అది పెట్టెలో ఉంది — మళ్ళీ ప్రయత్నించడానికి పంపు నొక్కండి.",
    "ఈ సమాధానం ఇంకా పంపబడలేదు. సరిచూసి పంపు నొక్కండి."),
  gu: m("અવાજ બંધ કરો", "ફરીથી સાંભળો", "તમે તૈયાર હો ત્યારે જવાબ આપો.", "હજી મોકલ્યું નથી", "અંગ્રેજીમાં",
    "અંગ્રેજી અનુવાદ બની શક્યો નથી. તમારા પોતાના શબ્દો સાચવેલા છે.", "મારા શબ્દો સુધારો", "હું આ ભાષામાં બોલું છું", "આપમેળે ઓળખો",
    "તમે કહેલી વાતનો થોડો ભાગ લખાણમાં ફેરવી શકાયો નથી. કૃપા કરીને તે ફરીથી બોલો અથવા ટાઇપ કરો.",
    "તમારો જવાબ મોકલી શકાયો નથી. તે બોક્સમાં છે — ફરી પ્રયાસ કરવા મોકલો દબાવો.",
    "આ જવાબ હજી મોકલાયો ન હતો. તેને તપાસીને મોકલો દબાવો."),
  kn: m("ಧ್ವನಿಯನ್ನು ನಿಲ್ಲಿಸಿ", "ಮತ್ತೆ ಕೇಳಿ", "ನೀವು ಸಿದ್ಧರಾದಾಗ ಉತ್ತರಿಸಿ.", "ಇನ್ನೂ ಕಳುಹಿಸಿಲ್ಲ", "ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ",
    "ಇಂಗ್ಲಿಷ್ ಅನುವಾದವನ್ನು ಮಾಡಲು ಆಗಲಿಲ್ಲ. ನಿಮ್ಮ ಸ್ವಂತ ಮಾತುಗಳು ಉಳಿಸಲಾಗಿವೆ.", "ನನ್ನ ಮಾತುಗಳನ್ನು ತಿದ್ದಿ", "ನಾನು ಮಾತನಾಡುತ್ತಿರುವ ಭಾಷೆ", "ಸ್ವಯಂಚಾಲಿತವಾಗಿ ಗುರುತಿಸಿ",
    "ನೀವು ಹೇಳಿದ್ದರಲ್ಲಿ ಒಂದು ಭಾಗವನ್ನು ಪಠ್ಯವಾಗಿ ಬದಲಾಯಿಸಲು ಆಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಅದನ್ನು ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.",
    "ನಿಮ್ಮ ಉತ್ತರವನ್ನು ಕಳುಹಿಸಲು ಆಗಲಿಲ್ಲ. ಅದು ಪೆಟ್ಟಿಗೆಯಲ್ಲಿದೆ — ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಲು ಕಳುಹಿಸಿ ಒತ್ತಿ.",
    "ಈ ಉತ್ತರವನ್ನು ಇನ್ನೂ ಕಳುಹಿಸಿರಲಿಲ್ಲ. ಪರಿಶೀಲಿಸಿ ಕಳುಹಿಸಿ ಒತ್ತಿ."),
  ml: m("ശബ്ദം നിർത്തുക", "വീണ്ടും കേൾക്കുക", "നിങ്ങൾ തയ്യാറാകുമ്പോൾ മറുപടി നൽകുക.", "ഇതുവരെ അയച്ചിട്ടില്ല", "ഇംഗ്ലീഷിൽ",
    "ഇംഗ്ലീഷ് പരിഭാഷ തയ്യാറാക്കാൻ കഴിഞ്ഞില്ല. നിങ്ങളുടെ സ്വന്തം വാക്കുകൾ സൂക്ഷിച്ചിട്ടുണ്ട്.", "എന്റെ വാക്കുകൾ തിരുത്തുക", "ഞാൻ സംസാരിക്കുന്ന ഭാഷ", "സ്വയം കണ്ടെത്തുക",
    "നിങ്ങൾ പറഞ്ഞതിന്റെ ഒരു ഭാഗം എഴുത്താക്കാൻ കഴിഞ്ഞില്ല. ദയവായി അത് വീണ്ടും പറയുക അല്ലെങ്കിൽ ടൈപ്പ് ചെയ്യുക.",
    "നിങ്ങളുടെ മറുപടി അയയ്ക്കാൻ കഴിഞ്ഞില്ല. അത് ബോക്സിലുണ്ട് — വീണ്ടും ശ്രമിക്കാൻ അയയ്ക്കുക അമർത്തുക.",
    "ഈ മറുപടി ഇതുവരെ അയച്ചിരുന്നില്ല. പരിശോധിച്ച് അയയ്ക്കുക അമർത്തുക."),
  pa: m("ਆਵਾਜ਼ ਰੋਕੋ", "ਦੁਬਾਰਾ ਸੁਣੋ", "ਜਦੋਂ ਤੁਸੀਂ ਤਿਆਰ ਹੋਵੋ ਤਾਂ ਜਵਾਬ ਦਿਓ।", "ਅਜੇ ਭੇਜਿਆ ਨਹੀਂ ਗਿਆ", "ਅੰਗਰੇਜ਼ੀ ਵਿੱਚ",
    "ਅੰਗਰੇਜ਼ੀ ਅਨੁਵਾਦ ਨਹੀਂ ਬਣ ਸਕਿਆ। ਤੁਹਾਡੇ ਆਪਣੇ ਸ਼ਬਦ ਸੁਰੱਖਿਅਤ ਹਨ।", "ਮੇਰੇ ਸ਼ਬਦ ਬਦਲੋ", "ਮੈਂ ਇਸ ਭਾਸ਼ਾ ਵਿੱਚ ਬੋਲ ਰਿਹਾ/ਰਹੀ ਹਾਂ", "ਆਪਣੇ ਆਪ ਪਛਾਣੋ",
    "ਤੁਹਾਡੀ ਕਹੀ ਗੱਲ ਦਾ ਕੁਝ ਹਿੱਸਾ ਲਿਖਤ ਵਿੱਚ ਨਹੀਂ ਬਦਲ ਸਕਿਆ। ਕਿਰਪਾ ਕਰਕੇ ਉਹ ਦੁਬਾਰਾ ਬੋਲੋ ਜਾਂ ਟਾਈਪ ਕਰੋ।",
    "ਤੁਹਾਡਾ ਜਵਾਬ ਭੇਜਿਆ ਨਹੀਂ ਜਾ ਸਕਿਆ। ਉਹ ਡੱਬੇ ਵਿੱਚ ਹੈ — ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਲਈ ਭੇਜੋ ਦਬਾਓ।",
    "ਇਹ ਜਵਾਬ ਅਜੇ ਭੇਜਿਆ ਨਹੀਂ ਗਿਆ ਸੀ। ਇਸਨੂੰ ਦੇਖ ਕੇ ਭੇਜੋ ਦਬਾਓ।"),
  ur: m("آواز روکیں", "دوبارہ سنیں", "جب آپ تیار ہوں تب جواب دیں۔", "ابھی بھیجا نہیں گیا", "انگریزی میں",
    "انگریزی ترجمہ نہیں بن سکا۔ آپ کے اپنے الفاظ محفوظ ہیں۔", "میرے الفاظ بدلیں", "میں اس زبان میں بول رہا/رہی ہوں", "خود بخود پہچانیں",
    "آپ کی کہی ہوئی بات کا کچھ حصہ متن میں نہیں بدل سکا۔ براہِ کرم اسے دوبارہ بولیں یا ٹائپ کریں۔",
    "آپ کا جواب بھیجا نہیں جا سکا۔ وہ خانے میں ہے — دوبارہ کوشش کے لیے بھیجیں دبائیں۔",
    "یہ جواب ابھی بھیجا نہیں گیا تھا۔ اسے دیکھ کر بھیجیں دبائیں۔"),
  ar: m("إيقاف الصوت", "استمع مرة أخرى", "أجب عندما تكون جاهزًا.", "لم تُرسل بعد", "بالإنجليزية",
    "تعذّر إعداد الترجمة الإنجليزية. كلماتك أنت محفوظة.", "تعديل كلماتي", "أنا أتحدث بـ", "اكتشاف تلقائي",
    "تعذّر تحويل جزء مما قلته إلى نص. يُرجى قوله مرة أخرى أو كتابته.",
    "تعذّر إرسال إجابتك. هي موجودة في المربع — اضغط إرسال للمحاولة مرة أخرى.",
    "لم تكن هذه الإجابة قد أُرسلت بعد. راجعها ثم اضغط إرسال."),
  es: m("Detener la voz", "Escuchar de nuevo", "Responda cuando esté listo.", "Aún no enviado", "En inglés",
    "No se pudo preparar la versión en inglés. Sus propias palabras están guardadas.", "Editar mis palabras", "Estoy hablando en", "Detectar automáticamente",
    "Una parte de lo que dijo no se pudo convertir en texto. Dígalo de nuevo o escríbalo.",
    "No se pudo enviar su respuesta. Está en el cuadro: pulse Enviar para intentarlo de nuevo.",
    "Esta respuesta aún no se había enviado. Revísela y pulse Enviar."),
  pt: m("Parar a voz", "Ouvir de novo", "Responda quando estiver pronto.", "Ainda não enviado", "Em inglês",
    "Não foi possível preparar a versão em inglês. As suas próprias palavras estão guardadas.", "Editar as minhas palavras", "Estou a falar em", "Detetar automaticamente",
    "Uma parte do que disse não pôde ser convertida em texto. Diga de novo ou escreva.",
    "Não foi possível enviar a sua resposta. Ela está na caixa — prima Enviar para tentar de novo.",
    "Esta resposta ainda não tinha sido enviada. Verifique e prima Enviar."),
  fr: m("Arrêter la voix", "Réécouter", "Répondez quand vous êtes prêt.", "Pas encore envoyé", "En anglais",
    "La version anglaise n'a pas pu être préparée. Vos propres mots sont enregistrés.", "Modifier mes mots", "Je parle en", "Détecter automatiquement",
    "Une partie de ce que vous avez dit n'a pas pu être transcrite. Veuillez la redire ou la saisir.",
    "Votre réponse n'a pas pu être envoyée. Elle est dans la zone de texte — appuyez sur Envoyer pour réessayer.",
    "Cette réponse n'avait pas encore été envoyée. Vérifiez-la et appuyez sur Envoyer."),
  de: m("Stimme stoppen", "Noch einmal anhören", "Antworten Sie, wenn Sie bereit sind.", "Noch nicht gesendet", "Auf Englisch",
    "Die englische Fassung konnte nicht erstellt werden. Ihre eigenen Worte sind gespeichert.", "Meine Worte bearbeiten", "Ich spreche", "Automatisch erkennen",
    "Ein Teil des Gesagten konnte nicht in Text umgewandelt werden. Bitte sagen Sie es noch einmal oder tippen Sie es ein.",
    "Ihre Antwort konnte nicht gesendet werden. Sie steht im Feld – drücken Sie Senden, um es erneut zu versuchen.",
    "Diese Antwort war noch nicht gesendet. Prüfen Sie sie und drücken Sie Senden."),
  id: m("Hentikan suara", "Dengarkan lagi", "Jawablah saat Anda siap.", "Belum dikirim", "Dalam bahasa Inggris",
    "Versi bahasa Inggris tidak dapat dibuat. Kata-kata Anda sendiri tersimpan.", "Ubah kata-kata saya", "Saya berbicara dalam", "Deteksi otomatis",
    "Sebagian dari yang Anda katakan tidak dapat diubah menjadi teks. Silakan ucapkan lagi atau ketik.",
    "Jawaban Anda tidak dapat dikirim. Jawaban ada di kotak — tekan Kirim untuk mencoba lagi.",
    "Jawaban ini belum dikirim. Periksa lalu tekan Kirim."),
  ja: m("音声を止める", "もう一度聞く", "準備ができたらお答えください。", "まだ送信されていません", "英語では",
    "英語版を作成できませんでした。あなた自身の言葉は保存されています。", "自分の言葉を編集", "話している言語", "自動で判別",
    "お話しの一部を文字にできませんでした。もう一度お話しいただくか、入力してください。",
    "回答を送信できませんでした。入力欄に残っています。送信を押してもう一度お試しください。",
    "この回答はまだ送信されていませんでした。確認して送信を押してください。"),
  zh: m("停止语音", "再听一遍", "准备好后再回答。", "尚未发送", "英文",
    "未能生成英文版本。您自己的原话已保存。", "修改我的话", "我说的语言是", "自动识别",
    "您说的一部分内容未能转成文字。请再说一遍或输入文字。",
    "您的回答未能发送。它在输入框中——请按发送重试。",
    "这条回答尚未发送。请检查后按发送。"),
  ko: m("음성 멈추기", "다시 듣기", "준비되시면 답해 주세요.", "아직 보내지 않음", "영어로",
    "영어 번역을 만들지 못했습니다. 직접 하신 말은 저장되어 있습니다.", "내 말 수정하기", "제가 말하는 언어", "자동으로 감지",
    "말씀하신 내용의 일부를 글로 바꾸지 못했습니다. 다시 말씀하시거나 입력해 주세요.",
    "답변을 보내지 못했습니다. 입력란에 남아 있습니다 — 보내기를 눌러 다시 시도하세요.",
    "이 답변은 아직 보내지 않았습니다. 확인하고 보내기를 누르세요."),
};

export function interviewVoiceMessages(language: string | null | undefined, ui?: Partial<Record<string, string>> | null): InterviewVoiceMessages {
  const b = String(language ?? "en").toLowerCase().split(/[-_]/)[0];
  const builtin = T[b];
  if (builtin) return builtin;
  const out = { ...EN };
  if (ui) for (const k of INTERVIEW_VOICE_KEYS) { const v = ui[k]; if (typeof v === "string" && v.trim()) out[k] = v; }
  return out;
}
