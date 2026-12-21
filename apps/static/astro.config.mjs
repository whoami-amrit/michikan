// @ts-check
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

function isTypesetTableBlock(node) {
  if (node?.type !== "element" || node.tagName !== "div") return false;
  const className = node.properties?.className;
  if (Array.isArray(className)) {
    return (
      className.includes("typeset-scroll") ||
      className.includes("typeset-table-block")
    );
  }
  if (typeof className === "string") {
    const classes = className.split(/\s+/);
    return (
      classes.includes("typeset-scroll") ||
      classes.includes("typeset-table-block")
    );
  }
  return false;
}

const satteriWrapTablesPlugin = {
  name: "wrap-tables",
  element: {
    filter: ["table"],
    visit(node, ctx) {
      if (isTypesetTableBlock(ctx.parent(node))) {
        return;
      }
      ctx.replaceNode(node, {
        type: "element",
        tagName: "div",
        properties: { className: ["typeset-table-block"] },
        children: [
          {
            type: "element",
            tagName: "p",
            properties: {
              className: ["typeset-table-hint"],
              "aria-hidden": "true",
            },
            children: [{ type: "text", value: "Scroll table horizontally →" }],
          },
          {
            type: "element",
            tagName: "div",
            properties: {
              className: ["typeset-scroll"],
              tabindex: "0",
              role: "region",
              "aria-label": "Scrollable table",
            },
            children: [node],
          },
        ],
      });
    },
  },
};

function wrapMarkdownTables() {
  return {
    name: "wrap-markdown-tables",
    hooks: {
      "astro:config:setup": ({ config }) => {
        const processor = config.markdown?.processor;
        if (
          processor?.name === "satteri" &&
          Array.isArray(processor.options?.hastPlugins)
        ) {
          processor.options.hastPlugins.push(satteriWrapTablesPlugin);
        }
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  site: "https://www.michikan.dev",
  integrations: [react(), wrapMarkdownTables()],

  vite: {
    plugins: [tailwindcss()],
  },
});
