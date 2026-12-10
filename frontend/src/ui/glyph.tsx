export const GLYPH_SETTINGS =
  "M4 7h9.5M18.5 7H20M4 12h1.5M10.5 12H20M4 17h7.5M16.5 17H20" +
  "M18.5 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M10.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z" +
  "M16.5 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z";

export function Glyph(props: { path?: string; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={props.size ?? 18}
      height={props.size ?? 18}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.path ?? ""} />
    </svg>
  );
}
