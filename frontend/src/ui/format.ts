export function ago(time: string) {
  const then = Date.parse(time);
  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 60) return "たった今";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}時間前`;
  if (seconds < 86400 * 7) return `${Math.floor(seconds / 86400)}日前`;
  const date = new Date(then);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}
