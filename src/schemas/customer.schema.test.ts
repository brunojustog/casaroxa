import { describe, it, expect } from "vitest";
import { customerListFiltersSchema } from "./customer.schema";

// Regressão: a busca da tela /clientes quebrava porque o form SEMPRE envia o Select de aniversário,
// cujo default é value="" ("qualquer mês"). O empty-string chegava ao schema como string (não undefined),
// e `.optional()` não o pulava → falhava a regex de mês → ZodError invalid_string → a página (Server
// Component) quebrava. birthdayMonth deve tolerar "" (e qualquer valor inválido) como "sem filtro".
describe("customerListFiltersSchema — busca de clientes", () => {
  it("submit típico do form com birthdayMonth vazio NÃO quebra (era o bug)", () => {
    const r = customerListFiltersSchema.parse({ search: "joão", active: "active", birthdayMonth: "" });
    expect(r.search).toBe("joão");
    expect(r.active).toBe("active");
    expect(r.birthdayMonth).toBeUndefined();
  });

  it("birthdayMonth vazio → undefined", () => {
    expect(customerListFiltersSchema.parse({ birthdayMonth: "" }).birthdayMonth).toBeUndefined();
  });

  it("mês válido é preservado", () => {
    expect(customerListFiltersSchema.parse({ birthdayMonth: "03" }).birthdayMonth).toBe("03");
    expect(customerListFiltersSchema.parse({ birthdayMonth: "12" }).birthdayMonth).toBe("12");
  });

  it("mês inválido (URL adulterada) NÃO quebra — vira undefined (defensivo)", () => {
    expect(customerListFiltersSchema.parse({ birthdayMonth: "13" }).birthdayMonth).toBeUndefined();
    expect(customerListFiltersSchema.parse({ birthdayMonth: "0" }).birthdayMonth).toBeUndefined();
    expect(customerListFiltersSchema.parse({ birthdayMonth: "abc" }).birthdayMonth).toBeUndefined();
  });

  it("birthdayMonth ausente → undefined; active default = active", () => {
    const r = customerListFiltersSchema.parse({});
    expect(r.birthdayMonth).toBeUndefined();
    expect(r.active).toBe("active");
  });
});
