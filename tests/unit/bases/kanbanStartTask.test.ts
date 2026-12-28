import { appendKanbanStartAction } from "../../../src/bases/kanbanCardActions";

function setup(status = "backlog") {
	const card = document.body.createDiv();
	card.dataset.status = status;
	const edit = jest.fn();
	card.addEventListener("click", edit);
	const statuses = [
		{ id: "in-progress", value: "doing" },
		{ id: "done", value: "done", isCompleted: true },
		{ id: "skip", value: "cancelled", isSkipped: true },
	];
	const plugin = {
		statusManager: {
			getStatusConfig: (value: string) => statuses.find((s) => s.value === value),
			getAllStatuses: () => statuses,
		},
		i18n: { translate: () => "开始任务" },
		updateTaskProperty: jest.fn().mockResolvedValue({ status: "doing" }),
		app: { workspace: { trigger: jest.fn() } },
	};
	const task = { path: "test.md", status: "backlog" };
	appendKanbanStartAction(card, task as any, plugin as any);
	return { card, edit, task, plugin };
}

it("moves directly to the configured in-progress value without editing or double submitting", async () => {
	const { card, task, plugin, edit } = setup();
	const button = card.querySelector("button")!;
	expect(button.dataset.tnNoDrag).toBe("true");
	button.click();
	button.click();
	await Promise.resolve();
	expect(edit).not.toHaveBeenCalled();
	expect(plugin.updateTaskProperty).toHaveBeenCalledTimes(1);
	expect(plugin.updateTaskProperty).toHaveBeenCalledWith(task, "status", "doing", { silent: true });
	expect(card.querySelector("button")).toBeNull();
	expect(plugin.app.workspace.trigger).toHaveBeenCalledWith("tasknotes:refresh-views");
});

it.each(["done", "doing", "cancelled"])("omits Start for effective status %s", (status) => {
	expect(setup(status).card.querySelector("button")).toBeNull();
});
