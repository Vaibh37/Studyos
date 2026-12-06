// Progressive enhancement of the native date input. The popover is in the
// top layer, so the planner can keep its compact layout and overflow rules.
import { addDays, localDate } from "./comeback-plan.js";

const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fieldLabel = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const asDate = key => new Date(key + "T00:00:00Z");
const monthStart = key => key.slice(0, 7) + "-01";
function shiftMonth(key, amount) {
  const date = asDate(monthStart(key));
  date.setUTCMonth(date.getUTCMonth() + amount);
  const start = date.toISOString().slice(0, 10);
  const lastDay = Number(addDays(shiftMonthStart(start, 1), -1).slice(-2));
  return start.slice(0, 8) + String(Math.min(Number(key.slice(-2)), lastDay)).padStart(2, "0");
}
function shiftMonthStart(key, amount) {
  const date = asDate(monthStart(key));
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 10);
}

export function enhanceExamDate(input, refreshBounds) {
  const trigger = document.getElementById("date-trigger");
  const calendar = document.getElementById("date-calendar");
  if (typeof calendar.showPopover !== "function") {
    return { sync() {}, focusInvalid() {} };
  }

  const value = document.getElementById("date-value");
  const grid = document.getElementById("date-grid");
  const month = document.getElementById("date-month");
  const previous = document.getElementById("date-prev");
  const next = document.getElementById("date-next");
  const tomorrow = document.getElementById("date-tomorrow");
  let active = input.min;
  let displayedMonth = monthStart(active);
  const clamp = key => key < input.min ? input.min : key > input.max ? input.max : key;
  const isOpen = () => calendar.matches(":popover-open");

  function sync() {
    value.textContent = input.value ? fieldLabel.format(asDate(input.value)) : "Choose date";
    trigger.classList.toggle("has-date", Boolean(input.value));
    trigger.removeAttribute("aria-invalid");
  }
  function focusInvalid() {
    trigger.setAttribute("aria-invalid", "true");
    trigger.focus();
  }
  function select(key) {
    refreshBounds();
    if (key < input.min || key > input.max) return;
    input.value = key;
    sync();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    calendar.hidePopover();
    trigger.focus({ preventScroll: true });
  }
  function focusActive() {
    grid.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
  }
  function render() {
    const first = asDate(displayedMonth);
    const offset = (first.getUTCDay() + 6) % 7;
    const count = Number(addDays(shiftMonthStart(displayedMonth, 1), -1).slice(-2));
    month.textContent = monthLabel.format(first);
    previous.disabled = displayedMonth <= monthStart(input.min);
    next.disabled = displayedMonth >= monthStart(input.max);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < 42; i++) {
      const day = i - offset + 1;
      if (day < 1 || day > count) {
        const blank = document.createElement("span");
        blank.setAttribute("aria-hidden", "true");
        fragment.append(blank);
        continue;
      }
      const key = addDays(displayedMonth, day - 1);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = day;
      button.dataset.date = key;
      button.disabled = key < input.min || key > input.max;
      button.tabIndex = !button.disabled && key === active ? 0 : -1;
      button.setAttribute("aria-label", dayLabel.format(asDate(key)));
      button.setAttribute("aria-pressed", String(key === input.value));
      if (key === localDate()) button.setAttribute("aria-current", "date");
      fragment.append(button);
    }
    grid.replaceChildren(fragment);
  }
  function moveMonth(amount) {
    active = clamp(shiftMonth(active, amount));
    displayedMonth = monthStart(active);
    render();
    if (document.activeElement === document.body || (amount < 0 ? previous.disabled : next.disabled)) focusActive();
  }
  function position() {
    if (!isOpen()) return;
    const field = trigger.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = calendar;
    const gap = 6;
    const pad = 12;
    const below = innerHeight - field.bottom;
    const above = field.top;
    const top = below < height + gap + pad && above > below ? above - height - gap : field.bottom + gap;
    calendar.style.top = Math.max(pad, Math.min(top, innerHeight - height - pad)) + "px";
    calendar.style.left = Math.max(pad, Math.min(field.left, innerWidth - width - pad)) + "px";
  }

  calendar.addEventListener("beforetoggle", event => {
    const opening = event.newState === "open";
    trigger.setAttribute("aria-expanded", String(opening));
    if (opening) {
      refreshBounds();
      active = clamp(input.value || input.min);
      displayedMonth = monthStart(active);
      render();
    }
  });
  calendar.addEventListener("toggle", event => {
    if (event.newState === "open") {
      position();
      focusActive();
    }
  });
  previous.addEventListener("click", () => moveMonth(-1));
  next.addEventListener("click", () => moveMonth(1));
  tomorrow.addEventListener("click", () => select(input.min));
  grid.addEventListener("click", event => {
    const day = event.target.closest("button[data-date]");
    if (day && !day.disabled) select(day.dataset.date);
  });
  grid.addEventListener("focusin", event => {
    const day = event.target.closest("button[data-date]");
    if (!day || day.disabled) return;
    active = day.dataset.date;
    grid.querySelector('[tabindex="0"]')?.setAttribute("tabindex", "-1");
    day.tabIndex = 0;
  });
  grid.addEventListener("keydown", event => {
    if (!event.target.matches("button[data-date]")) return;
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let destination;
    if (event.key in offsets) destination = addDays(active, offsets[event.key]);
    else if (event.key === "PageUp" || event.key === "PageDown") destination = shiftMonth(active, event.key === "PageUp" ? -1 : 1);
    else if (event.key === "Home" || event.key === "End") {
      const weekday = (asDate(active).getUTCDay() + 6) % 7;
      destination = addDays(active, event.key === "Home" ? -weekday : 6 - weekday);
    } else return;
    event.preventDefault();
    active = clamp(destination);
    displayedMonth = monthStart(active);
    render();
    focusActive();
  });
  window.addEventListener("resize", position);
  window.addEventListener("scroll", position, true);

  // The native field remains the date value and fallback. The enhanced
  // control validates through the same planner bounds on submission.
  input.hidden = true;
  input.disabled = true;
  document.getElementById("exam-date-label").htmlFor = trigger.id;
  calendar.hidden = false;
  trigger.hidden = false;
  sync();
  return { sync, focusInvalid };
}
