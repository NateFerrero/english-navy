import { el, clear } from "../ui.mjs";
import { page } from "../layout.mjs";
import { navigate } from "../router.mjs";
import { getApi } from "../api/index.mjs";
import { getSessionEmail } from "../session.mjs";

export function renderProclamations(outlet) {
  if (!getSessionEmail()) {
    navigate("/signin", { replace: true });
    return;
  }

  const realmId = new URLSearchParams(window.location.search).get("id") || "";
  const title = el("h2", { text: "Realm" });
  const description = el("p", { class: "subtitle" });
  const body = el("div", { role: "status", text: "Loading proclamations..." });
  const card = el("div", { class: "card wide-card" }, [
    el("p", {}, [el("a", { class: "btn btn-small btn-ghost", href: `/realms/${encodeURIComponent(realmId)}`, "data-link": "", text: "Back to Realm" })]),
    title,
    description,
    body,
  ]);
  clear(outlet);
  outlet.append(page(card));

  function composer(list) {
    const input = el("textarea", { id: "proclamation-body", rows: "6", maxlength: "10000", required: "" });
    const error = el("p", { class: "error", role: "alert" });
    const status = el("p", { class: "muted", role: "status" });
    const submit = el("button", { type: "submit", class: "btn btn-primary", text: "Publish proclamation" });
    const form = el("form", { class: "stack-form panel" }, [
      el("h3", { text: "New proclamation" }),
      el("div", { class: "field" }, [
        el("label", { for: "proclamation-body", text: "Proclamation text" }),
        input,
        el("p", { class: "muted", text: "Plain text, up to 10,000 characters. Published proclamations are read-only." }),
        error,
      ]),
      submit,
      status,
    ]);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      error.textContent = "";
      status.textContent = "";
      if (!input.value.trim()) {
        error.textContent = "Enter proclamation text.";
        return;
      }
      submit.disabled = true;
      submit.textContent = "Publishing...";
      try {
        const { proclamation } = await getApi().createProclamation({ realmId, body: input.value });
        list.querySelector(".proclamation-empty")?.remove();
        list.prepend(proclamationEntry(proclamation));
        input.value = "";
        error.textContent = "";
        status.textContent = `Proclamation ${proclamation.id} published.`;
      } catch (err) {
        error.textContent = err.message || "Could not publish the proclamation.";
      } finally {
        submit.disabled = false;
        submit.textContent = "Publish proclamation";
      }
    });
    return form;
  }

  function proclamationEntry(proclamation) {
    return el("li", { class: "proclamation-entry" }, [
      el("article", {}, [
        el("h4", { text: `Proclamation ${proclamation.id}` }),
        el("time", {
          class: "muted",
          datetime: proclamation.createdAt,
          text: new Date(proclamation.createdAt).toLocaleString(),
        }),
        el("p", { class: "proclamation-text", text: proclamation.body }),
      ]),
    ]);
  }

  async function load() {
    try {
      const { realm, proclamations } = await getApi().listProclamations({ realmId });
      title.textContent = realm.title;
      description.textContent = realm.description;
      const list = el("ul", { class: "entity-list", "aria-live": "polite" }, proclamations.map(proclamationEntry));
      if (!proclamations.length) {
        list.append(el("li", { class: "muted proclamation-empty", text: "No proclamations yet. The first will be Proclamation 1." }));
      }
      clear(body);
      body.removeAttribute("role");
      if (realm.role === "owner") body.append(composer(list));
      body.append(el("section", { class: "panel" }, [
        el("h3", { text: "Proclamations" }),
        el("p", { class: "muted", text: "The Realm owner's announcements, newest first." }),
        list,
      ]));
    } catch (err) {
      clear(body);
      body.append(
        el("p", { class: "alert alert-error", role: "alert", text: err.message || "Could not load proclamations." }),
        el("button", { class: "btn btn-ghost", type: "button", text: "Try again", onclick: load })
      );
    }
  }
  load();
}
