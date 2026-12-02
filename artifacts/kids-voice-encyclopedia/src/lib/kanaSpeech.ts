// あいうえおモードで、文字そのものの音を端末の音声合成（AI音声）で読み上げる。
// 音声ファイルは持たず、端末に内蔵された日本語ボイスを使う。
// 日本語ボイスが無い・音声合成が使えない環境では何もせず即座に解決し、
// カードの録音音声だけが流れる従来の動きになる。

let pendingFinish: (() => void) | null = null;

/** 読み上げ中なら止める。待機中の Promise も解決して、次へ進める。 */
export function stopKanaSpeech(): void {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // 音声合成が使えない環境では何もしない。
  }
  if (pendingFinish) {
    const finish = pendingFinish;
    pendingFinish = null;
    finish();
  }
}

/**
 * 指定したかなを1文字読み上げ、読み終わったら解決する Promise を返す。
 * onend が来ない環境向けに、保険のタイムアウトでも解決する。
 */
export function speakKana(kana: string): Promise<void> {
  return new Promise((resolve) => {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      resolve();
      return;
    }
    // 前の読み上げが残っていたら止める（前の Promise もここで解決される）。
    stopKanaSpeech();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (pendingFinish === finish) pendingFinish = null;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 1800);
    pendingFinish = finish;
    try {
      const utterance = new SpeechSynthesisUtterance(kana);
      utterance.lang = 'ja-JP';
      // 内蔵ボイスは低く暗く聞こえるため、ピッチを上げて明るい印象にする。
      utterance.rate = 0.95;
      utterance.pitch = 1.5;
      // 日本語ボイスの中では女性ボイス（iOS の Kyoko など）を優先する。
      const japaneseVoices = synth
        .getVoices()
        .filter((voice) => voice.lang && voice.lang.toLowerCase().startsWith('ja'));
      const japaneseVoice =
        japaneseVoices.find((voice) => /kyoko|female|woman/i.test(voice.name)) ?? japaneseVoices[0];
      if (japaneseVoice) utterance.voice = japaneseVoice;
      utterance.onend = finish;
      utterance.onerror = finish;
      synth.speak(utterance);
    } catch {
      finish();
    }
  });
}
