import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { Dialog } from "@/components/ui/dialog";

function Harness(props: Partial<React.ComponentProps<typeof Dialog>> = {}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>abrir</button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Título do diálogo"
        description="Descrição do diálogo"
        footer={<button>Ação</button>}
        {...props}
      >
        <input aria-label="campo" />
      </Dialog>
    </div>
  );
}

describe("Dialog", () => {
  it("fechado não renderiza; aberto renderiza role=dialog aria-modal + aria-labelledby/describedby", async () => {
    render(<Harness />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByText("abrir"));
    const dlg = screen.getByRole("dialog");
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect(dlg.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dlg.getAttribute("aria-describedby")).toBeTruthy();
    // o id de labelledby aponta pro título
    const labelId = dlg.getAttribute("aria-labelledby")!;
    expect(document.getElementById(labelId)?.textContent).toContain("Título do diálogo");
  });

  it("foco entra no diálogo ao abrir", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("abrir"));
    const dlg = screen.getByRole("dialog");
    expect(dlg.contains(document.activeElement)).toBe(true);
  });

  it("Escape fecha (default); foco volta ao trigger", async () => {
    render(<Harness />);
    const trigger = screen.getByText("abrir");
    await userEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger); // retorno de foco
  });

  it("Escape NÃO fecha quando closeOnEscape=false", async () => {
    render(<Harness closeOnEscape={false} />);
    await userEvent.click(screen.getByText("abrir"));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });

  it("clique no backdrop fecha (default)", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("abrir"));
    const dlg = screen.getByRole("dialog");
    const backdrop = dlg.parentElement!.querySelector('[aria-hidden="true"]') as HTMLElement;
    await userEvent.click(backdrop);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Tab/Shift+Tab mantêm o foco DENTRO do diálogo (trap)", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("abrir"));
    const dlg = screen.getByRole("dialog");
    // várias tabulações não escapam do painel
    for (let i = 0; i < 6; i++) await userEvent.tab();
    expect(dlg.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) await userEvent.tab({ shift: true });
    expect(dlg.contains(document.activeElement)).toBe(true);
  });
});
