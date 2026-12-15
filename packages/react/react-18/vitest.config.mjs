// The tests of ../test, with React 18: React, React DOM and Testing Library are this folder's (React 18), for the
// package's code and the tests alike. Testing Library is processed here, so its own imports of React take them too.
import { dirname } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = createRequire(import.meta.url);
const dir = (name) => dirname(here.resolve(`${name}/package.json`)).replaceAll("\\", "/");
const own = ["react-dom", "react", "@testing-library/react"].map((name) => ({ find: new RegExp(`^${name}(/.*)?$`), replacement: `${dir(name)}$1` }));

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: { alias: own },
  test: {
    name: "react-18",
    env: { EXPECT_REACT: "18" },
    include: ["test/**/*.test.{ts,tsx}"],
    server: { deps: { inline: [/@testing-library[\\/]react/] } },
  },
});
