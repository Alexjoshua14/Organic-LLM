// The design workflow installs both packages. Exercise the same boundary as
// RolloverLabel even when TypeScript resolves its JSX runtime inside design.
import type { CSSProperties } from "../../llm/design/node_modules/@types/react";

export function DesignStyle({ style }: { style: CSSProperties }) {
  return <span style={style} />;
}
