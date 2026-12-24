import { InputRule, Extension } from "@tiptap/core";

/** Typing `[text](https://…)` makes a link, as it would in Markdown source. */
export const MarkdownLinkInput = Extension.create({
  name: "markdownLinkInput",
  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|[^!\\])(\[([^[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+)\))$/,
        handler: ({ state, range, match }) => {
          const [, source, label, href] = match;
          const link = state.schema.marks.link;

          if (!source || !label || !href || !link) return null;
          state.tr
            .replaceWith(
              range.to - source.length,
              range.to,
              state.schema.text(label, [link.create({ href })])
            )
            .removeStoredMark(link);
        },
      }),
    ];
  },
});
