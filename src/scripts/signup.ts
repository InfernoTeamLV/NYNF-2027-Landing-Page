const form = document.querySelector<HTMLFormElement>("#join form");
const done = document.querySelector<HTMLElement>("#join .done");

type Field = "first" | "last" | "email" | "phone";
type Confirmation = "local" | "service_texts";

const rules: Record<Field, [valid: (value: string) => boolean, message: string]> = {
  first: [(v) => v !== "", "Enter your first name."],
  last: [(v) => v !== "", "Enter your last name."],
  email: [(v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Enter an email like name@example.com."],
  phone: [(v) => /^1?\d{10}$/.test(v.replace(/\D/g, "")), "Enter a 10-digit phone number."],
};
const names = Object.keys(rules) as Field[];

const confirmations: Record<Confirmation, string> = {
  local: "This offer is only for people new to INFERNO in Las Vegas.",
  service_texts: "Check this box to continue.",
};
const confirmationNames = Object.keys(confirmations) as Confirmation[];

if (form && done) {
  const input = (name: string) => form.querySelector<HTMLInputElement>(`#${name}`)!;
  const type = () => form.querySelector<HTMLInputElement>("[name=type]:checked")!;
  const isDemo = form.dataset.demo !== undefined;

  const showError = (name: string, message: string) => {
    if (message) input(name).setAttribute("aria-invalid", "true");
    else input(name).removeAttribute("aria-invalid");
    form.querySelector(`#${name}-error`)!.textContent = message;
  };
  const showFormError = (message: string) =>
    form.querySelectorAll(".form-error").forEach((element, index) => {
      element.textContent = String(index + 1) === form.dataset.step ? message : "";
    });

  // The browser's own checks stay on for anyone without JavaScript.
  form.noValidate = true;
  form.querySelector<HTMLButtonElement>(".step-1 [type=submit]")!.disabled = false;
  for (const name of names) input(name).addEventListener("input", () => showError(name, ""));
  for (const name of confirmationNames) input(name).addEventListener("change", () => showError(name, ""));

  form.querySelector(".tabs")!.addEventListener("change", () => {
    form.dataset.step = "1";
    showFormError("");
  });
  form.querySelector(".back")!.addEventListener("click", () => {
    form.dataset.step = "1";
    showFormError("");
    input("first").focus();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>(`.step-${form.dataset.step} [type=submit]`)!;
    if (button.getAttribute("aria-disabled") === "true") return;
    showFormError("");

    const invalid = names.filter((name) => {
      const [valid, message] = rules[name];
      const ok = valid(input(name).value.trim());
      showError(name, ok ? "" : message);
      return !ok;
    });
    if (invalid[0]) {
      form.dataset.step = "1";
      input(invalid[0]).focus();
      return;
    }

    const choice = type();
    const isNew = choice.value === "non-member";
    if (isNew && form.dataset.step === "1") {
      form.dataset.step = "2";
      form.querySelector<HTMLElement>("#confirm-title")!.focus();
      return;
    }
    if (isNew) {
      const missing = confirmationNames.filter((name) => !input(name).checked);
      for (const name of confirmationNames) showError(name, missing.includes(name) ? confirmations[name] : "");
      if (missing[0]) {
        input(missing[0]).focus();
        return;
      }
    }

    // functions/api/signup.ts checks this again and passes it to Coach Engine.
    const entry = {
      type: choice.value,
      first_name: input("first").value,
      last_name: input("last").value,
      email: input("email").value,
      phone: input("phone").value,
      challenge_texts: !isNew && input("texts").checked,
      lives_local_and_new: isNew && input("local").checked,
      service_texts: isNew && input("service_texts").checked,
      marketing_texts: input(isNew ? "marketing_texts" : "member_marketing_texts").checked,
      company: input("company").value,
    };

    const label = [...button.childNodes];
    button.setAttribute("aria-disabled", "true");
    button.replaceChildren("Sending…");
    try {
      if (!isDemo) {
        const response = await fetch("/api/signup", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(entry),
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 503) {
          showFormError("Online sign-up isn't open yet. Please sign up at the front desk.");
          return;
        }
        if (!response.ok) throw new Error(`Sign-up failed with status ${response.status}`);
      }
      const name = input("first").value.trim().toUpperCase();
      done.querySelectorAll("[data-name]").forEach((element) => (element.textContent = name));
      form.reset();
      // The confirmation text follows the choice, so keep it.
      choice.checked = true;
      form.hidden = true;
      done.hidden = false;
      done.focus();
    } catch {
      showFormError("That didn't go through. Please try again, or sign up at the front desk.");
    } finally {
      button.removeAttribute("aria-disabled");
      button.replaceChildren(...label);
    }
  });
}
