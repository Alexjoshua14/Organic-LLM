import { createRoot } from "react-dom/client";

import { BrowserLab } from "./browser-lab";

import { readStudy } from "@/app/sandbox/prototypes/arcadia-shell/_lib/scenes";

const { ArcadiaShellLab } = await import(
  "@/app/sandbox/prototypes/arcadia-shell/_components/arcadia-shell-lab"
);
const params = new URLSearchParams(window.location.search);
const initial = readStudy(params.get("layout"), params.get("scene"));

createRoot(document.getElementById("root")!).render(
  <BrowserLab>
    <ArcadiaShellLab initial={initial} />
  </BrowserLab>
);
