import { ScheduledDatePopover } from "../../../src/components/ScheduledDatePopover";

const labels = {
	today: "今天",
	tomorrow: "明天",
	thisWeek: "本周",
	thisMonth: "本月",
	duration: "按天数",
	dates: "按日期",
	selectStart: "选择开始日期",
	selectEnd: "结束",
	clear: "清除",
	previousMonth: "上个月",
	nextMonth: "下个月",
	chooseDate: "选择日期",
};

describe("ScheduledDatePopover", () => {
	beforeEach(() => {
		document.body.empty();
		jest.clearAllMocks();
	});

	it("selects tomorrow from the quick actions", () => {
		const anchor = document.body.createEl("button");
		const onSelect = jest.fn();
		new ScheduledDatePopover({
			anchor,
			currentDate: "2026-08-05",
			labels,
			now: new Date(2026, 7, 5),
			onSelect,
		}).show();
		const tomorrow = Array.from(
			document.querySelectorAll<HTMLButtonElement>(".tn-scheduled-date-popover__quick-button")
		).find((button) => button.textContent === labels.tomorrow);
		tomorrow?.click();

		expect(onSelect).toHaveBeenCalledWith("2026-08-06");
		expect(document.querySelector(".tn-scheduled-date-popover")).toBeNull();
	});

	it("selects Monday through Sunday even on Saturday", () => {
		const anchor = document.body.createEl("button");
		const onSelect = jest.fn();
		new ScheduledDatePopover({
			anchor,
			currentDate: "2026-08-05",
			labels,
			now: new Date(2026, 7, 8),
			onSelect,
		}).show();
		const week = Array.from(
			document.querySelectorAll<HTMLButtonElement>(".tn-scheduled-date-popover__quick-button")
		).find((button) => button.textContent === labels.thisWeek);
		week?.click();
		expect(onSelect).toHaveBeenCalledWith("2026-08-03", "2026-08-09");
	});

	it("switches from a range to one day without extra controls", () => {
		const onSelect = jest.fn();
		new ScheduledDatePopover({
			anchor: document.body.createEl("button"), currentDate: "2026-12-01",
			currentEnd: "2026-12-31", labels, onSelect,
		}).show();
		document.querySelector<HTMLButtonElement>(".tn-plan-modes button")!.click();
		expect(document.querySelector(".tn-scheduled-date-popover input")).toBeNull();
		document.querySelector<HTMLButtonElement>('[data-date="2026-12-31"]')!.click();
		expect(onSelect).toHaveBeenCalledWith("2026-12-31");
	});

	it("orders a reverse range without saving the first click", () => {
		const onSelect = jest.fn();
		new ScheduledDatePopover({
			anchor: document.body.createEl("button"), currentDate: "2026-08-05", labels, onSelect,
		}).show();
		document.querySelector<HTMLButtonElement>(".tn-plan-modes button:last-child")?.click();
		document.querySelector<HTMLButtonElement>('[data-date="2026-08-12"]')?.click();
		expect(onSelect).not.toHaveBeenCalled();
		document.querySelector<HTMLButtonElement>('[data-date="2026-08-04"]')?.click();
		expect(onSelect).toHaveBeenCalledWith("2026-08-04", "2026-08-12");
	});

	it("clears an existing scheduled date", () => {
		const anchor = document.body.createEl("button");
		const onClear = jest.fn();
		new ScheduledDatePopover({
			anchor,
			currentDate: "2026-08-05",
			labels,
			onSelect: jest.fn(),
			onClear,
		}).show();
		const clear = document.querySelector<HTMLButtonElement>(
			".tn-scheduled-date-popover__actions button"
		);
		clear?.click();
		expect(onClear).toHaveBeenCalledTimes(1);
		expect(document.querySelector(".tn-scheduled-date-popover")).toBeNull();
	});
});
