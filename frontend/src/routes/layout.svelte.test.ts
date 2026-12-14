// @vitest-environment jsdom
import { render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { expect, it, vi } from 'vitest';
import Layout from './+layout.svelte';

const { page, navigating, invalidateAll } = vi.hoisted(() => ({
	page: { data: {} as { loadedAt?: number } },
	navigating: { to: null as object | null },
	invalidateAll: vi.fn<() => Promise<void>>()
}));
vi.mock('$app/state', () => ({ page, navigating }));
vi.mock('$app/navigation', () => ({ invalidateAll, goto: vi.fn() }));

it('only reloads stale forecast pages on visibility and coalesces overlapping returns', async () => {
	const now = 100_000;
	vi.spyOn(Date, 'now').mockReturnValue(now);
	const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
	const change = () => document.dispatchEvent(new Event('visibilitychange'));
	const pending = Promise.withResolvers<void>();
	invalidateAll.mockReturnValueOnce(pending.promise);
	const { unmount } = render(Layout, {
		children: createRawSnippet(() => ({ render: () => '<div></div>' }))
	});

	change();
	page.data.loadedAt = now - 59_999;
	change();
	page.data.loadedAt = now - 60_000;
	visibility.mockReturnValue('hidden');
	change();
	expect(invalidateAll).not.toHaveBeenCalled();

	visibility.mockReturnValue('visible');
	navigating.to = {};
	change();
	expect(invalidateAll).not.toHaveBeenCalled();
	navigating.to = null;
	change();
	change();
	expect(invalidateAll).toHaveBeenCalledTimes(1);
	page.data.loadedAt = now;
	pending.resolve();
	await pending.promise;
	change();
	expect(invalidateAll).toHaveBeenCalledTimes(1);

	page.data.loadedAt = now - 60_000;
	change();
	expect(invalidateAll).toHaveBeenCalledTimes(2);
	await unmount();
	change();
	expect(invalidateAll).toHaveBeenCalledTimes(2);
});
