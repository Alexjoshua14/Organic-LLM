These are components that Alex is manually developing. As they get complete, I'll utilize agents to pull the components into the main application, looping it in where I see fit.

## Preview on the Molecules stage

Import your component into `index.ts` and add an entry to `moleculePreviews`:

```ts
{ id: "flipboard", title: "Flipboard", Preview: Flipboard }
```

Use a unique `id`. If the component needs props, register a prop-free preview wrapper that supplies sample data. `/sandbox/prototypes/molecules` renders each entry in registry order; no page edits needed.
