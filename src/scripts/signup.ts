import { isClosed, openCheckout, resumeCheckout, type Outcome } from "./checkout";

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
/** Answers from the server that trying again won't change. */
const problems: Record<number, string> = {
  409: "You've already paid and signed up, so there's nothing more to do. Questions? Ask the front desk.",
  410: "Challenge sign-ups have closed. Questions? Ask the front desk.",
  429: "That's a lot of tries. Please wait a minute, then try again.",
  503: "Online sign-up isn't open yet. Please sign up at the front desk.",
};

const card = "Get your challenge card at your first class";
const endings: Record<Outcome, [title: string, text: string]> = {
  member: ["YOU'RE IN", `${card} on Monday, January 4th. Bring water.`],
  received: ["WE'VE GOT IT", `Your sign-up is saved and we're finishing it now. ${card} on Monday, January 4th.`],
  paid: [
    "YOU'RE IN",
    `Your $98 payment is confirmed. We'll contact you about starting your 14 Day Experience. ${card}.`,
  ],
};

const send = async (entry: object): Promise<Response> => {
  // The build drops this branch, and the demo with it, unless PUBLIC_DEMO is "true".
  if (import.meta.env.PUBLIC_DEMO === "true") return (await import("./demo")).signUp(entry);
  return fetch("/api/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(entry),
    signal: AbortSignal.timeout(20_000),
  });
};

const confirmationNames = Object.keys(confirmations) as Confirmation[];

if (form && done) {
  const input = (name: string) => form.querySelector<HTMLInputElement>(`#${name}`)!;
  const type = () => form.querySelector<HTMLInputElement>("[name=type]:checked")!;

  /** Only for sign-ups that the server confirmed. */
  const finish = (outcome: Outcome, firstName: string) => {
    const [title, text] = endings[outcome];
    done.querySelector("[data-done-title]")!.textContent = title;
    done.querySelector("[data-done-text]")!.textContent = text;
    done.querySelector("[data-name]")!.textContent = firstName.toUpperCase();
    const choice = type();
    form.reset();
    // The rest of the section follows the choice, so keep it.
    choice.checked = true;
    form.querySelector<HTMLFieldSetElement>(".tabs")!.disabled = true;
    form.dataset.step = "done";
    done.focus();
  };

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
  form.querySelectorAll("[data-back]").forEach((button) =>
    button.addEventListener("click", () => {
      const isPaying = form.dataset.step === "3";
      form.dataset.step = isPaying ? "2" : "1";
      showFormError("");
      (isPaying ? form.querySelector<HTMLElement>("#confirm-title")! : input("first")).focus();
    }),
  );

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
      marketing_texts: isNew && input("marketing_texts").checked,
      company: input("company").value,
    };

    const label = [...button.childNodes];
    button.setAttribute("aria-disabled", "true");
    button.replaceChildren("Sending…");
    try {
      const response = await send(entry);
      const problem = problems[response.status];
      if (problem) return showFormError(problem);
      if (!response.ok) throw new Error(`Sign-up failed with status ${response.status}`);
      const answer = (await response.json()) as { state: string; token?: string; checkoutUrl?: string; staffConfirms?: boolean };
      const firstName = entry.first_name.trim();
      if (answer.token && answer.checkoutUrl) {
        const { token, checkoutUrl } = answer;
        const person = {
          name: `${firstName} ${entry.last_name.trim()}`,
          email: entry.email.trim(),
          phone: entry.phone.trim(),
        };
        openCheckout({ token, checkoutUrl, person, firstName, staffConfirms: answer.staffConfirms === true }, finish);
      } else {
        finish(answer.state === "enrolled" ? "member" : "received", firstName);
      }
    } catch {
      showFormError("That didn't go through. Please try again, or sign up at the front desk.");
    } finally {
      button.removeAttribute("aria-disabled");
      button.replaceChildren(...label);
    }
  });

  // Someone who refreshed the page while paying picks up where they were, even after the deadline.
  if (!resumeCheckout(finish) && isClosed()) {
    form.hidden = true;
    document.querySelector<HTMLElement>("#join .closed")!.hidden = false;
  }
}
