/**
 * モード切り替え用SE（あいうえお ⇔ ずかん）。
 * ページをめくる紙の音とは別に、WebAudioで合成する軽い2音のスイッチ音。
 * 開くときは上がる音程、戻るときは下がる音程にして、切り替え方向が耳でも分かるようにする。
 * 音声ファイルは使わない。失敗しても画面操作に影響しないよう、すべて握りつぶす。
 */
let sharedContext: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedContext) sharedContext = new Ctx();
    return sharedContext;
  } catch {
    return null;
  }
}

function playNote(context: AudioContext, destination: AudioNode, frequency: number, startAt: number, duration: number) {
  const oscillator = context.createOscillator();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(frequency, startAt);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(0.16, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);
  oscillator.connect(gain).connect(destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.02);
}

/** 'in' = あいうえおを開く（音程が上がる）、'out' = ずかんに戻る（音程が下がる）。 */
export function playModeSwitchSound(direction: 'in' | 'out'): boolean {
  const context = getContext();
  if (!context) return false;
  try {
    if (context.state === 'suspended') void context.resume();
    const now = context.currentTime;
    const [first, second] = direction === 'in' ? [740, 1108] : [1108, 740];
    playNote(context, context.destination, first, now, 0.1);
    playNote(context, context.destination, second, now + 0.07, 0.16);
    return true;
  } catch {
    return false;
  }
}
