import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// globals=false → imports explícitos. Desmonta a árvore React entre testes.
afterEach(() => {
  cleanup();
});
