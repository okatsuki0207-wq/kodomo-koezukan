import { APP_VERSION } from './version';

/**
 * ホーム画面アプリは前の画面を掴んだまま再開されることがあり、公開した
 * 新しい版が届かないことがある。しばらく裏に回ってから戻ってきたときに
 * サーバー側の version.json と自分の版を比べ、違っていて、かつ画面を
 * 開いていない落ち着いた状態のときだけ読み直して最新版にする。
 */
const MIN_HIDDEN_MS = 60_000;
const MIN_CHECK_INTERVAL_MS = 5 * 60_000;

export function startAppUpdateWatcher(canReload: () => boolean): () => void {
  let hiddenAt: number | null = null;
  let lastCheck = 0;
  let checking = false;

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (document.visibilityState !== 'visible') return;
    const hiddenFor = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = null;
    if (hiddenFor < MIN_HIDDEN_MS) return;
    const now = Date.now();
    if (checking || now - lastCheck < MIN_CHECK_INTERVAL_MS) return;
    checking = true;
    lastCheck = now;
    void (async () => {
      try {
        const baseUrl = typeof import.meta.env === 'object' ? import.meta.env.BASE_URL : '/';
        const response = await fetch(`${baseUrl}version.json?ts=${now}`, { cache: 'no-store' });
        if (!response.ok) return;
        const data = (await response.json()) as { version?: unknown };
        if (typeof data.version === 'string' && data.version !== APP_VERSION && canReload()) {
          window.location.reload();
        }
      } catch {
        // オフライン時などは静かに諦める。次に戻ってきたときにまた確かめる。
      } finally {
        checking = false;
      }
    })();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => document.removeEventListener('visibilitychange', onVisibilityChange);
}
