import Page from "@/components/layout/page";
import { PageContentFrame, PageNavBack } from "@/components/layout/page-content-frame";
import { moleculePreviews } from "@/components/molecules";

export default function MoleculesPage() {
  return (
    <Page className="items-stretch justify-start overflow-hidden">
      <div className="h-full min-h-0 w-full overflow-y-auto pb-inset-lg">
        <PageContentFrame maxWidth="7xl" withTopClearance>
          <PageNavBack href="/sandbox/prototypes">← Prototypes</PageNavBack>
          <header className="my-stack-lg">
            <h1 className="text-3xl font-light">Molecules</h1>
            <p className="text-sm text-muted-foreground">A stage for components in progress.</p>
          </header>

          {moleculePreviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No previews yet. Add one to <code>components/molecules/index.ts</code>.
            </p>
          ) : (
            <>
              <nav aria-label="Molecule previews" className="mb-stack-lg">
                <ul className="flex flex-wrap gap-inline-md">
                  {moleculePreviews.map(({ id, title }) => (
                    <li key={id}>
                      <a className="text-sm underline" href={`#${id}`}>
                        {title}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="grid gap-stack-lg justify-center">
                {moleculePreviews.map(({ id, title, Preview }) => (
                  <section
                    key={id}
                    id={id}
                    aria-labelledby={`${id}-title`}
                    className="grid gap-stack-md rounded-lg border border-border p-inset-lg"
                  >
                    <h2 id={`${id}-title`} className="text-lg font-medium">
                      {title}
                    </h2>
                    <Preview />
                  </section>
                ))}
              </div>
            </>
          )}
        </PageContentFrame>
      </div>
    </Page>
  );
}
