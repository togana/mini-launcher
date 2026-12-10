import { css, cva } from "../../styled-system/css";

const ellipsis = { minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" } as const;

export const row = css({
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: "gap",
  h: "row",
  px: "gutter",
  _selected: {
    bg: "select",
    _before: {
      content: '""',
      position: "absolute",
      left: 0,
      top: "9px",
      bottom: "9px",
      w: "3px",
      borderRadius: "0 2px 2px 0",
      bg: "accent",
    },
  },
});

export const lead = css({ flex: "none", display: "grid", placeItems: "center", w: "icon", h: "icon", color: "ink3" });
export const name = cva({
  base: { flex: "0 1 auto", ...ellipsis, fontWeight: 500 },
  variants: { compact: { true: { fontWeight: 400, fontSize: "13px" } } },
});
export const sub = css({ flex: "1 1 0", ...ellipsis, color: "ink3", fontSize: "12px" });
export const when = css({
  flex: "none",
  ml: "auto",
  color: "ink3",
  fontSize: "11.5px",
  fontVariantNumeric: "tabular-nums",
});

export const icon = css({ display: "block", w: "icon", h: "icon" });
export const thumb = css({
  display: "block",
  w: "icon",
  h: "icon",
  objectFit: "cover",
  borderRadius: "5px",
  bg: "raised",
  boxShadow: "0 0 0 0.5px {colors.hairline}",
});

export const list = css({
  minHeight: 0,
  m: 0,
  p: 0,
  listStyle: "none",
  overflowY: "auto",
  overscrollBehavior: "contain",
});

export const footerBar = css({
  display: "flex",
  justifyContent: "space-between",
  gap: "gap",
  m: 0,
  py: "8px",
  px: "gutter",
  borderTop: "1px solid {colors.hairline}",
  color: "ink2",
  fontSize: "11.5px",
  whiteSpace: "nowrap",
});
export const truncate = css({ overflow: "hidden", textOverflow: "ellipsis" });
export const tabular = css({ flex: "none", fontVariantNumeric: "tabular-nums" });

// 条件で隠す要素に足す。display を持つクラスと並べても負けないよう、! をつけている。
export const hidden = css({ display: "none!" });

export const focusRing = { outline: "2px solid {colors.accent}", outlineOffset: "1px" } as const;
