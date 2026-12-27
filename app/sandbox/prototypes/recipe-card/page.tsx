import { RecipeCardLab } from "./_components/recipe-card-lab";

import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";

export default function RecipeCardPrototypePage() {
  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="h-full min-h-0 w-full overflow-y-auto pb-inset-lg">
        <PageContentFrame maxWidth="7xl" withTopClearance>
          <PageNavBack href="/sandbox/prototypes">← Prototypes</PageNavBack>
          <header className="my-stack-lg">
            <h1 className="text-3xl font-light">Recipe card</h1>
            <p className="text-sm text-muted-foreground">
              A glance card that opens in place into the full recipe. Sized by its own width.
            </p>
          </header>
          <RecipeCardLab />
        </PageContentFrame>
      </div>
    </Page>
  );
}
