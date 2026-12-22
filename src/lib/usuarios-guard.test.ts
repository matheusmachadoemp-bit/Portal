import { test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_TARGET_FORBIDDEN_MESSAGE, canActOnTargetUser } from "@/lib/usuarios-guard";

const ROLES = ["ADMINISTRADOR", "GESTOR", "GERENTE", "SUPERVISOR", "COLABORADOR"];

test("Administrador pode agir sobre qualquer cargo (inclusive outro Administrador e a si mesmo)", () => {
  for (const target of ROLES) {
    assert.equal(canActOnTargetUser("ADMINISTRADOR", target), true, target);
  }
});

test("alvo Administrador: nenhum outro cargo pode alterar nem excluir", () => {
  for (const caller of ["GESTOR", "GERENTE", "SUPERVISOR", "COLABORADOR"]) {
    assert.equal(canActOnTargetUser(caller, "ADMINISTRADOR"), false, caller);
  }
});

test("alvo Administrador: cargo desconhecido, vazio ou com outra grafia é negado (nega por padrão)", () => {
  for (const caller of ["", "administrador", "Administrador", "ADMIN", "ADMINISTRADOR ", "SUPERUSER", "undefined"]) {
    assert.equal(canActOnTargetUser(caller, "ADMINISTRADOR"), false, JSON.stringify(caller));
  }
});

test("Gestor continua podendo agir sobre Gerente, Supervisor e Colaborador (comportamento de antes)", () => {
  for (const target of ["GERENTE", "SUPERVISOR", "COLABORADOR"]) {
    assert.equal(canActOnTargetUser("GESTOR", target), true, target);
  }
});

test("Gestor agindo sobre outro Gestor não muda (fora do escopo desta trava)", () => {
  assert.equal(canActOnTargetUser("GESTOR", "GESTOR"), true);
});

test("alvo que não é Administrador: a trava não interfere, qualquer que seja o cargo de quem chama", () => {
  for (const caller of ROLES) {
    for (const target of ["GESTOR", "GERENTE", "SUPERVISOR", "COLABORADOR"]) {
      assert.equal(canActOnTargetUser(caller, target), true, `${caller} -> ${target}`);
    }
  }
});

test("a mensagem de erro é clara e em português", () => {
  assert.equal(ADMIN_TARGET_FORBIDDEN_MESSAGE, "Apenas um Administrador pode alterar ou excluir um usuário Administrador.");
});
