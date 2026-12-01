(() => {
  "use strict";
  const en = {
    title: "CMS accounts", editor: "Content editor", logout: "Sign out", login: "Sign in", email: "Email",
    password: "Password", newPassword: "New password (12 characters or more)", directory: "Accounts",
    refresh: "Refresh", create: "Create an account", createButton: "Create account", roles: "Roles",
    audit: "Recent account changes", cancel: "Cancel", confirm: "Confirm", active: "Active", inactive: "Disabled",
    reset: "Reset password", disable: "Disable", enable: "Enable", revoke: "Revoke sessions", remove: "Delete account",
    saved: "Account change saved.", noChanges: "No account changes yet.", connection: "Could not reach the CMS.",
    denied: "Only CMS administrators can manage accounts.", expired: "Sign in again to continue.",
    site: "Site", agency: "Agency console", sites: "Sites", auditNav: "Audit log", actions: "Actions",
    accountsEmpty: "This site has no accounts.", signedInAs: "Signed in as",
  };
  const fr = {
    title: "Comptes du CMS", editor: "Éditeur de contenu", logout: "Se déconnecter", login: "Se connecter", email: "Adresse e-mail",
    password: "Mot de passe", newPassword: "Nouveau mot de passe (12 caractères minimum)", directory: "Comptes",
    refresh: "Actualiser", create: "Créer un compte", createButton: "Créer le compte", roles: "Rôles",
    audit: "Modifications récentes des comptes", cancel: "Annuler", confirm: "Confirmer", active: "Actif", inactive: "Désactivé",
    reset: "Réinitialiser le mot de passe", disable: "Désactiver", enable: "Réactiver", revoke: "Révoquer les sessions", remove: "Supprimer le compte",
    saved: "Modification enregistrée.", noChanges: "Aucune modification pour le moment.", connection: "Impossible de joindre le CMS.",
    denied: "Seuls les administrateurs du CMS peuvent gérer les comptes.", expired: "Reconnectez-vous pour continuer.",
    site: "Site", agency: "Console d’agence", sites: "Sites", auditNav: "Journal", actions: "Actions",
    accountsEmpty: "Ce site n’a aucun compte.", signedInAs: "Connecté en tant que",
  };
  const lang = document.documentElement.lang;
  const w = lang === "fr" ? fr : en;
  const element = id => document.getElementById(id);
  const { login, workspace, status, logout, create, change } = Object.fromEntries(
    ["login", "workspace", "status", "logout", "create", "change"].map(id => [id, element(id)]));
  const changeForm = element("change-form");
  const sitePicker = element("site");
  const agency = document.body.dataset.agency === "true";
  const changePassword = changeForm.elements.namedItem("password");
  let data;
  let pending;
  let busy = false;
  const csrf = () => document.cookie.split(/;\s*/).find(value => value.startsWith("__Host-nth_cms_csrf="))?.split("=")[1];
  document.title = w.title;
  for (const node of document.querySelectorAll("[data-label]")) node.textContent = w[node.dataset.label];
  if (agency) {
    document.title = `${w.agency} · NullToHero`;
    document.querySelector("h1").textContent = w.agency;
    element("editor-link").hidden = true;
  }

  async function post(path, body) {
    const headers = { "content-type": "application/json" };
    const token = csrf();
    if (token) headers["x-nth-csrf"] = token;
    let response;
    try {
      response = await fetch(`/api/cms${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    } catch { throw new Error(w.connection); }
    const result = await response.json().catch(() => ({}));
    if (response.ok) return result;
    const error = new Error(result.error || w.connection);
    error.status = response.status;
    throw error;
  }

  function signedOut(message = "") {
    data = null;
    workspace.hidden = true;
    login.hidden = false;
    logout.hidden = !csrf();
    status.textContent = message;
    element("agency-nav").hidden = true;
    element("agency-actor").hidden = true;
    if (change.open) change.close();
  }

  function roleFields(fieldset, selected = []) {
    for (const old of fieldset.querySelectorAll("label")) old.remove();
    for (const role of data.roles) {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "roles";
      input.value = role;
      input.checked = selected.includes(role);
      label.append(input, role);
      fieldset.append(label);
    }
  }

  function showChange(operation, account) {
    if (busy) return;
    pending = { operation, email: account.email };
    changeForm.reset();
    element("change-title").textContent = w[operation];
    element("change-email").textContent = account.email;
    element("change-error").textContent = "";
    element("change-roles").hidden = operation !== "roles";
    element("change-secret").hidden = operation !== "reset";
    changePassword.required = operation === "reset";
    roleFields(element("change-roles"), account.roles);
    change.showModal();
  }

  function render(result, message = "") {
    data = result;
    login.hidden = true;
    workspace.hidden = false;
    logout.hidden = false;
    status.textContent = agency ? message : message || data.actor;
    if (agency) {
      const actor = element("agency-actor");
      actor.textContent = data.actor;
      actor.setAttribute("aria-label", `${w.signedInAs} ${data.actor}`);
      actor.hidden = false;
      element("agency-nav").hidden = false;
    }
    element("site-picker").hidden = !data.sites;
    if (data.sites) {
      sitePicker.replaceChildren(...data.sites.map(({ site, label }) => new Option(label, site)));
      sitePicker.value = data.site;
    }
    roleFields(element("create-roles"), data.roles.includes("editor") ? ["editor"] : []);
    const accounts = element("accounts");
    accounts.replaceChildren();
    if (agency && !data.accounts.length) {
      const empty = document.createElement("p");
      empty.className = "account-empty";
      empty.textContent = w.accountsEmpty;
      accounts.append(empty);
    }
    for (const account of data.accounts) {
      const article = document.createElement("article");
      article.className = "account";
      const identity = document.createElement("p");
      const name = document.createElement("strong");
      name.textContent = account.email;
      if (agency) {
        const details = document.createElement("span");
        details.className = "account-details";
        const state = document.createElement("span");
        state.className = `account-state ${account.active ? "is-active" : "is-disabled"}`;
        state.textContent = account.active ? w.active : w.inactive;
        details.append(state);
        for (const role of account.roles) {
          const chip = document.createElement("span");
          chip.className = "account-role";
          chip.textContent = role;
          details.append(chip);
        }
        identity.append(name, details);
      } else {
        identity.append(name, ` · ${account.active ? w.active : w.inactive} · ${account.roles.join(", ")}`);
      }
      const buttons = document.createElement("div");
      buttons.className = "actions";
      buttons.setAttribute("aria-label", account.email);
      const menu = agency ? document.createElement("details") : null;
      for (const operation of ["roles", "reset", account.active ? "disable" : "enable", "revoke", "remove"]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = w[operation];
        button.addEventListener("click", () => {
          if (menu) {
            menu.open = false;
            menu.querySelector("summary").focus();
          }
          showChange(operation, account);
        });
        buttons.append(button);
      }
      if (menu) {
        article.dataset.account = account.email;
        article.setAttribute("aria-label", account.email);
        menu.className = "account-menu";
        menu.setAttribute("name", "agency-accounts");
        const summary = document.createElement("summary");
        summary.textContent = w.actions;
        summary.setAttribute("aria-label", `${w.actions} · ${account.email}`);
        menu.append(summary, buttons);
        article.append(identity, menu);
      } else {
        article.append(identity, buttons);
      }
      accounts.append(article);
    }
    const audit = element("audit");
    const records = data.audit.length ? data.audit : [null];
    audit.replaceChildren(...records.map(entry => {
      const li = document.createElement("li");
      li.textContent = entry ? `${new Date(entry.at).toLocaleString(lang)} · ${entry.actor} · ${w[entry.operation] || entry.operation} · ${entry.email}${entry.roles ? ` · ${entry.roles.join(", ")}` : ""}` : w.noChanges;
      return li;
    }));
  }

  const accountsCall = (params, site = data?.site) => post("", { action: "accounts", params: { ...params, site } });

  function report(error, target = status) {
    if (error.status === 401) signedOut(w.expired);
    else if (error.status === 403) signedOut(w.denied);
    else target.textContent = error.message;
  }

  async function withButton(button, action, onError = report) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    sitePicker.disabled = true;
    try { await action(); } catch (error) { onError(error); }
    finally { button.disabled = false; sitePicker.disabled = false; busy = false; }
  }

  const submit = (form, action, onError) => form.addEventListener("submit", event => {
    event.preventDefault();
    if (event.submitter?.disabled) return;
    void withButton(event.submitter || form.querySelector("button:last-child"), () => action(new FormData(form)), onError);
  });

  submit(login, async form => {
    await post("/session", { email: form.get("email"), password: form.get("password") });
    render(await accountsCall({ operation: "list" }));
  }, error => { status.textContent = error.status === 403 ? w.denied : error.message; });
  submit(create, async form => {
    const result = await accountsCall({ operation: "create", email: form.get("email"), password: form.get("password"), roles: form.getAll("roles") });
    create.reset();
    render(result, w.saved);
  });
  submit(changeForm, async form => {
    const params = { ...pending };
    if (params.operation === "roles") params.roles = form.getAll("roles");
    if (params.operation === "reset") params.password = form.get("password");
    render(await accountsCall(params), w.saved);
    change.close();
    if (params.email === data.actor && (!data.site || data.site === data.sessionSite)) {
      signedOut(`${w.saved} ${w.expired}`);
    } else if (agency) {
      const row = Array.from(element("accounts").children).find(account => account.dataset.account === params.email);
      (row?.querySelector("summary") || element("refresh")).focus();
    }
  }, error => report(error, element("change-error")));

  change.addEventListener("close", () => changeForm.reset());
  element("cancel").addEventListener("click", () => change.close());
  element("refresh").addEventListener("click", event => void withButton(event.currentTarget, async () => render(await accountsCall({ operation: "list" }))));
  sitePicker.addEventListener("change", () => {
    const target = sitePicker.value;
    // Keep the displayed registry and its selected site aligned until the load succeeds.
    sitePicker.value = data.site;
    void withButton(sitePicker, async () => render(await accountsCall({ operation: "list" }, target)));
  });
  logout.addEventListener("click", () => void withButton(logout, async () => {
    await post("/session", { action: "logout" });
    login.reset();
    signedOut();
  }));
  login.addEventListener("submit", () => { login.elements.namedItem("password").value = ""; });

  if (csrf()) accountsCall({ operation: "list" }).then(render).catch(error => signedOut(error.status === 403 ? w.denied : error.status === 401 ? "" : error.message));
  else signedOut();
})();
