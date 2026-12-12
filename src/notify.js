// Web通知（ロック画面・通知センター向け、ベストエフォート）
// iOS は「ホーム画面に追加」したアプリでのみ通知が使える（iOS 16.4以降）
export const notifySupported = () => 'Notification' in window && 'serviceWorker' in navigator;
export const notifyPermission = () => (notifySupported() ? Notification.permission : 'unsupported');

export async function requestNotify() {
  if (!notifySupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function notify(title, body, { silent = false } = {}) {
  if (notifyPermission() !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const opts = { body, tag: 'd3m', renotify: true, silent, icon: import.meta.env.BASE_URL + 'icons/icon-192.png', badge: import.meta.env.BASE_URL + 'icons/icon-192.png' };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch { /* noop */ }
}
