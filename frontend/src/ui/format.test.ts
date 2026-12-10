import { expect, test } from "vitest";
import { ago } from "./format";

const NOW = Date.parse("2026-12-11T12:00:00+09:00");
const before = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

test.each([
  [0, "たった今"],
  [59, "たった今"],
  [60, "1分前"],
  [3599, "59分前"],
  [3600, "1時間前"],
  [86399, "23時間前"],
  [86400, "1日前"],
  [86400 * 7 - 1, "6日前"],
])("%i 秒前は「%s」", (seconds, text) => {
  expect(ago(before(seconds), NOW)).toBe(text);
});

test("7日より前は日付で出す", () => {
  const then = new Date(2026, 10, 3, 9, 30);

  expect(ago(then.toISOString(), NOW)).toBe("11月3日");
});

test("時計がずれて未来の時刻になっていても「たった今」", () => {
  expect(ago(before(-120), NOW)).toBe("たった今");
});
