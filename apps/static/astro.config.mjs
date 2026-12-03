// @ts-check
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

function isTypesetScrollWrapper(node) {
  if (node?.type !== "element" || node.tagName !== "div") return false;
  const className = node.properties?.className;
  if (Array.isArray(className)) return className.includes("typeset-scroll");
  if (typeof className === "string") {
    return className.split(/\s+/).includes("typeset-scroll");
  }
  return false;
}

const satteriWrapTablesPlugin = {
  name: "wrap-tables",
  element: {
    filter: ["table"],
    visit(node, ctx) {
      if (isTypesetScrollWrapper(ctx.parent(node))) {
        return;
      }
      ctx.wrapNode(node, {
        type: "element",
        tagName: "div",
        properties: { className: ["typeset-scroll"] },
        children: [],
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
  integrations: [react(), wrapMarkdownTables()],

  vite: {
    plugins: [tailwindcss()],
  },
});
