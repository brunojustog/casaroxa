import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }) }));
vi.mock("@/server/actions/products", () => ({ createProductAction: vi.fn(), updateProductAction: vi.fn(), deleteProductAction: vi.fn(), deactivateProductAction: vi.fn() }));
vi.mock("@/components/ai/AiDescriptionButton", () => ({ AiDescriptionButton: () => null }));
vi.mock("@/components/admin/upload/ImageUploadField", () => ({ ImageUploadField: () => null }));
vi.mock("@/components/admin/upload/GalleryUploadField", () => ({ GalleryUploadField: () => null }));

import { ProductForm } from "./ProductForm";

/**
 * RC E-B — gate de UI do ProductForm SEM dependências novas (react-dom/server já está no lock produtivo):
 * o form normal oferece "Casa & Churrasco" (label humano, nunca enum cru como texto) e expõe Subcategoria com datalist.
 */
describe("ProductForm (SSR) · E-B", () => {
  it("create: 9 categorias com label humano, incluindo Casa & Churrasco; campo subcategoria com datalist", () => {
    const html = renderToStaticMarkup(createElement(ProductForm as never, { mode: { type: "create" }, subcategoryOptions: ["Carvão", "Panelas de Ferro"] } as never));
    expect(html).toContain('<option value="CASA_CHURRASCO">Casa &amp; Churrasco</option>');
    expect((html.match(/<select[^>]*id="category"[\s\S]*?<\/select>/)?.[0].match(/<option /g) ?? []).length).toBe(9);
    expect(html).not.toMatch(/>CASA_CHURRASCO</); // enum cru nunca como texto visível
    expect(html).toContain('id="subcategory"');
    expect(html).toContain('list="subcategory-options"');
    expect(html).toContain('<option value="Carvão">');
    expect(html).toContain('<option value="Panelas de Ferro">');
  });

  it("edit: em modo edição o form segue oferecendo Casa & Churrasco e o campo subcategoria (prefill é client-side/RHF — coberto pelo schema/service)", () => {
    const html = renderToStaticMarkup(createElement(ProductForm as never, {
      mode: { type: "edit", id: "p1" },
      defaultValues: { name: "Carvão Pacote 4kg", category: "CASA_CHURRASCO", subcategory: "Carvão", type: "SIMPLES", status: "ATIVO", active: true, showInMenu: false, requiresKitchen: false, salePrice: 23 },
      subcategoryOptions: ["Carvão"],
    } as never));
    expect(html).toContain('<option value="CASA_CHURRASCO">Casa &amp; Churrasco</option>');
    expect(html).toContain('id="subcategory"');
    expect(html).toContain('<option value="Carvão">');
  });
});
