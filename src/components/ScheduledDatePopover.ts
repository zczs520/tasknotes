import {
	addCalendarDays,
	CalendarMonthGrid,
	formatCalendarDate,
	parseCalendarDate,
	type CalendarMonthGridLabels,
} from "./CalendarMonthGrid";

export interface ScheduledDatePopoverLabels extends CalendarMonthGridLabels {
	today: string;
	tomorrow: string;
	thisWeek: string;
	thisMonth: string;
	duration: string;
	dates: string;
	selectStart: string;
	selectEnd: string;
	clear: string;
}

export interface ScheduledDatePopoverOptions {
	anchor: HTMLElement;
	currentDate: string;
	currentEnd?: string;
	labels: ScheduledDatePopoverLabels;
	locale?: string;
	now?: Date;
	onSelect: (date: string, end?: string) => void;
	onClear?: () => void;
}

export class ScheduledDatePopover {
	private static active: ScheduledDatePopover | null = null;
	private root: HTMLElement | null = null;
	private readonly ownerDocument: Document;
	private readonly view: Window;

	constructor(private readonly options: ScheduledDatePopoverOptions) {
		this.ownerDocument = options.anchor.ownerDocument;
		this.view = this.ownerDocument.defaultView ?? window;
	}

	show(): void {
		if (ScheduledDatePopover.active) ScheduledDatePopover.active.close();
		ScheduledDatePopover.active = this;

		const root = this.ownerDocument.createElement("div");
		root.className = "tasknotes-plugin tn-scheduled-date-popover";
		root.setAttribute("role", "dialog");
		root.dataset.tnNoDrag = "true";
		root.addEventListener("click", (event) => event.stopPropagation());
		root.addEventListener("mousedown", (event) => event.stopPropagation());
		this.ownerDocument.body.appendChild(root);
		this.root = root;

		const quickActions = root.createDiv("tn-scheduled-date-popover__quick-actions");
		const now = this.options.now ?? new Date();
		this.addQuickAction(quickActions, this.options.labels.today, formatCalendarDate(now));
		this.addQuickAction(
			quickActions,
			this.options.labels.tomorrow,
			formatCalendarDate(addCalendarDays(now, 1))
		);
		const monday = addCalendarDays(now, -((now.getDay() + 6) % 7));
		this.addQuickAction(
			quickActions,
			this.options.labels.thisWeek,
			formatCalendarDate(monday),
			formatCalendarDate(addCalendarDays(monday, 6))
		);
		this.addQuickAction(
			quickActions,
			this.options.labels.thisMonth,
			formatCalendarDate(new Date(now.getFullYear(), now.getMonth(), 1)),
			formatCalendarDate(new Date(now.getFullYear(), now.getMonth() + 1, 0))
		);

		const labels = this.options.labels;
		const modes = root.createDiv("tn-plan-modes");
		const duration = modes.createEl("button", { text: labels.duration, attr: { type: "button" } });
		const dates = modes.createEl("button", { text: labels.dates, attr: { type: "button" } });
		const hint = root.createDiv({ cls: "tn-plan-hint", attr: { "aria-live": "polite" } });
		let start = "";
		let byDate = Boolean(this.options.currentEnd);
		const calendar = root.createDiv("tn-scheduled-date-popover__calendar");
		const grid = new CalendarMonthGrid({
			container: calendar,
			labels: this.options.labels,
			locale: this.options.locale,
			visibleMonth: parseCalendarDate(this.options.currentDate) ?? now,
			selectedStart: this.options.currentDate,
			selectedEnd: this.options.currentEnd,
			today: now,
			onSelect: (date) => {
				if (!byDate) return this.select(date);
				if (!start) {
					start = date;
					grid.setSelection(start);
					hint.textContent = start + " · " + this.options.labels.selectEnd;
					return;
				}
				if (date < start) this.select(date, start);
				else this.select(start, date);
			},
		});
		const setMode = (range: boolean) => {
			byDate = range;
			start = "";
			duration.setAttribute("aria-pressed", String(!range));
			dates.setAttribute("aria-pressed", String(range));
			hint.hidden = !range;
			hint.textContent = labels.selectStart;
			grid.setSelection(this.options.currentDate, range ? this.options.currentEnd : "");
		};
		duration.addEventListener("click", () => setMode(false));
		dates.addEventListener("click", () => setMode(true));
		setMode(byDate);
		if (this.options.currentDate && this.options.onClear) {
			const actions = root.createDiv("tn-scheduled-date-popover__actions");
			const clearButton = actions.createEl("button", {
				text: this.options.labels.clear,
				attr: { type: "button" },
			});
			clearButton.addEventListener("click", () => {
				this.options.onClear?.();
				this.close();
			});
		}

		this.position();
		this.view.setTimeout(() => root.querySelector<HTMLButtonElement>("button")?.focus(), 0);
		this.ownerDocument.addEventListener("mousedown", this.handleOutsidePointer, true);
		this.ownerDocument.addEventListener("keydown", this.handleKeydown, true);
		this.view.addEventListener("resize", this.closeOnViewportChange);
		this.view.addEventListener("scroll", this.closeOnViewportChange, true);
	}

	close(): void {
		this.ownerDocument.removeEventListener("mousedown", this.handleOutsidePointer, true);
		this.ownerDocument.removeEventListener("keydown", this.handleKeydown, true);
		this.view.removeEventListener("resize", this.closeOnViewportChange);
		this.view.removeEventListener("scroll", this.closeOnViewportChange, true);
		this.root?.remove();
		this.root = null;
		if (ScheduledDatePopover.active === this) ScheduledDatePopover.active = null;
	}

	private addQuickAction(
		container: HTMLElement,
		label: string,
		date: string,
		end?: string
	): void {
		const button = container.createEl("button", {
			text: label,
			cls: "tn-scheduled-date-popover__quick-button",
			attr: { type: "button" },
		});
		button.addEventListener("click", () => this.select(date, end));
	}

	private select(date: string, end?: string): void {
		if (end && end !== date) this.options.onSelect(date, end);
		else this.options.onSelect(date);
		this.close();
	}

	private position(): void {
		if (!this.root) return;
		const anchorRect = this.options.anchor.getBoundingClientRect();
		const rootRect = this.root.getBoundingClientRect();
		const gap = 6;
		const margin = 10;
		let left = anchorRect.left + this.view.scrollX;
		left = Math.min(left, this.view.scrollX + this.view.innerWidth - rootRect.width - margin);
		left = Math.max(this.view.scrollX + margin, left);
		let top = anchorRect.bottom + this.view.scrollY + gap;
		if (anchorRect.bottom + rootRect.height + gap > this.view.innerHeight - margin) {
			top = anchorRect.top + this.view.scrollY - rootRect.height - gap;
		}
		this.root.style.left = `${left}px`;
		this.root.style.top = `${Math.max(this.view.scrollY + margin, top)}px`;
	}

	private readonly handleOutsidePointer = (event: MouseEvent): void => {
		const target = event.target as Node | null;
		if (target && (this.root?.contains(target) || this.options.anchor.contains(target))) return;
		this.close();
	};

	private readonly handleKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		this.close();
		this.options.anchor.focus();
	};

	private readonly closeOnViewportChange = (event: Event): void => {
		if (event.type === "scroll" && this.root?.contains(event.target as Node)) return;
		this.close();
	};
}
