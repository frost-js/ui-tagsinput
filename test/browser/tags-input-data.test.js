import { expect, test } from '#test';

test.describe('TagsInput remote results', () => {
    test.beforeEach(async ({ page }) => {
        await page.evaluate(() => {
            $.setHtml(document.body,
                '<label for="tags">Fruit</label><select id="tags" multiple class="input-outline">' +
                '<option value="Apple" selected>Apple label</option></select>',
            );
            window.requests = [];
            window.getResults = (request) => {
                let resolve;
                let reject;
                const promise = new Promise((success, failure) => {
                    resolve = success;
                    reject = failure;
                });
                const entry = { request, resolve, reject, cancelled: false };
                promise.cancel = () => entry.cancelled = true;
                window.requests.push(entry);
                return promise;
            };
        });
    });

    test('reports a renderer failure without partial results or a loading error', async ({ page }) => {
        await page.evaluate(() => {
            const node = document.querySelector('#tags');
            $.addEvent(node, 'rendererror.ui.tagsinput', (event) => window.failure = event.detail.error.message);
            UI.TagsInput.init(node, {
                minSearch: 0,
                debounce: 0,
                getResults: () => ({ results: ['Orange', 'Banana'] }),
                renderResult(item) {
                    const text = item.text ?? item;
                    if (text === 'Banana') {
                        throw new Error('Invalid renderer');
                    }
                    return text;
                },
            }).show();
        });
        await expect.poll(() => page.evaluate(() => window.failure)).toBe('Invalid renderer');
        await expect(page.getByRole('option')).toHaveCount(0);
        await expect(page.getByRole('status')).toHaveCount(0);
    });

    for (const throws of [false, true]) {
        test(`keeps the replacement search when a renderer ${throws ? 'throws' : 'returns'}`, async ({ page }) => {
            await page.evaluate((throws) => {
                const input = $.findOne('#tags');
                window.terms = [];
                UI.TagsInput.init(input, {
                    minSearch: 0,
                    debounce: 0,
                    getResults({ term }) {
                        window.terms.push(term || '');
                        return term ? new Promise(() => {}) : { results: ['Old', 'Other'] };
                    },
                    renderResult(item) {
                        const search = document.querySelector('input');
                        if (!search.value) {
                            search.value = 'new';
                            search.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                        if (throws) {
                            throw new Error('Replaced search');
                        }
                        return item.text ?? item;
                    },
                }).show();
            }, throws);

            await expect.poll(() => page.evaluate(() => window.terms)).toEqual(['', 'new']);
            await expect(page.getByRole('option')).toHaveCount(0);
            await expect(page.getByRole('status')).toHaveText('Loading..');
        });
    }

    test.describe('responses', () => {
        test('hides suggestions for an empty response', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                debounce: 0,
                minSearch: 0,
                getResults: () => ({ results: [] }),
            }).show());
            await expect(page.getByRole('option')).toHaveCount(0);
            await expect(page.getByRole('listbox')).toBeHidden();
        });

        test('normalizes and deduplicates primitive results', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                debounce: 0,
                minSearch: 0,
                getResults: () => ({ results: [0, 'Banana', 'Banana', null, undefined] }),
            }).show());
            await expect(page.getByRole('option')).toHaveText(['0', 'Banana']);
            await page.getByRole('option', { name: '0', exact: true }).click();
            await expect(page.locator('#tags')).toHaveValues(['Apple', '0']);
        });

        test('shows loading until the request resolves and omits an empty term', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                debounce: 0,
                minSearch: 0,
                getResults: window.getResults,
            }).show());
            await expect(page.getByRole('status')).toHaveText('Loading..');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.requests[0].request.offset)).toBe(0);
            expect(await page.evaluate(() => Object.hasOwn(window.requests[0].request, 'term'))).toBe(false);
            await page.evaluate(() => window.requests[0].resolve({ results: ['Banana'] }));
            await expect(page.getByRole('option')).toHaveText(['Banana']);
            await expect(page.getByRole('status')).toHaveCount(0);
        });
    });

    test.describe('errors and retry', () => {
        for (const failure of ['throw', 'reject', 'malformed']) {
            test(`shows an error after a search ${failure} and allows retry`, async ({ page }) => {
                await page.evaluate((failure) => {
                    let first = true;
                    UI.TagsInput.init($.findOne('#tags'), {
                        debounce: 0,
                        getResults: () => {
                            if (first) {
                                first = false;
                                if (failure === 'throw') {
                                    throw new Error('Unavailable');
                                }
                                if (failure === 'reject') {
                                    return Promise.reject(new Error('Unavailable'));
                                }
                                return { results: 'Invalid' };
                            }
                            return { results: ['Banana'] };
                        },
                    });
                }, failure);
                await page.getByRole('combobox').fill('bad');
                await expect(page.getByRole('status')).toHaveText('Error loading data.');
                await page.getByRole('combobox').fill('Banana');
                await expect(page.getByRole('option')).toHaveText(['Banana']);
                await expect(page.getByRole('status')).toHaveCount(0);
            });
        }
    });

    test.describe('cancellation', () => {
        test('aborts the search only when the owning form accepts a reset', async ({ page }) => {
            await page.evaluate(() => {
                const field = $.findOne('#tags');
                const form = document.createElement('form');
                form.id = 'owner';
                document.body.append(form);
                field.setAttribute('form', 'owner');

                UI.TagsInput.init(field, {
                    debounce: 0,
                    minSearch: 0,
                    getResults({ signal }) {
                        window.signal = signal;
                        return new Promise((_, reject) => {
                            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                        });
                    },
                }).show();
                form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
            });

            await expect.poll(() => page.evaluate(() => window.signal instanceof window.AbortSignal)).toBe(true);
            const owner = page.locator('#owner');
            await owner.evaluate((form) => {
                form.reset();
                return new Promise((resolve) => setTimeout(resolve, 0));
            });
            expect(await page.evaluate(() => window.signal.aborted)).toBe(false);

            await owner.evaluate((form) => form.reset());
            await expect.poll(() => page.evaluate(() => window.signal.aborted)).toBe(true);
            await expect(page.getByRole('listbox')).toHaveCount(0);
        });

        test('aborts before a provider that disposes the component returns its cancel hook', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.TagsInput.init($.findOne('#tags'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults(request) {
                        const pending = window.getResults(request);
                        component.dispose();
                        window.aborted = request.signal.aborted;
                        return pending;
                    },
                });
                component.show();
            });

            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.aborted)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
        });

        test('observes rejection when a late cancel hook throws', async ({ page }) => {
            await page.evaluate(() => {
                window.cancellations = 0;
                const component = UI.TagsInput.init($.findOne('#tags'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults({ signal }) {
                        const result = new Promise((resolve, reject) => {
                            signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
                        });
                        result.cancel = () => {
                            window.cancellations++;
                            throw new Error('Cancellation failed');
                        };
                        component.dispose();
                        return result;
                    },
                });
                component.show();
            });

            await expect.poll(() => page.evaluate(() => window.cancellations)).toBe(1);
            await expect(page.locator('.tagsinput-menu')).toHaveCount(0);
        });

        test('allows an abort listener to dispose the component during hide', async ({ page }) => {
            await page.evaluate(() => {
                const component = UI.TagsInput.init($.findOne('#tags'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults(request) {
                        request.signal.addEventListener('abort', () => component.dispose(), { once: true });
                        return window.getResults(request);
                    },
                });
                component.show();
            });

            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => $('#tags').tagsinput('hide'));
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            await expect(page.locator('#tags')).toBeVisible();
        });

        test('keeps disabled native options out of remote suggestions', async ({ page }) => {
            await page.evaluate(() => {
                $.append('#tags', '<option disabled>Banana</option>');
                UI.TagsInput.init($.findOne('#tags'), {
                    debounce: 0,
                    minSearch: 0,
                    getResults: window.getResults,
                }).show();
            });
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => window.requests[0].resolve({ results: ['Banana', 'Pear'] }));
            await expect(page.getByRole('option')).toHaveText(['Pear']);
        });

        test('cancels the previous search and ignores stale responses', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                getResults: window.getResults,
                debounce: 0,
            }));
            await page.getByRole('combobox').fill('old');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.getByRole('combobox').fill('new');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(0);
            expect(await page.evaluate(() => window.requests[1].request.term)).toBe('new');
            expect(await page.evaluate(() => window.requests[1].request.signal.aborted)).toBe(false);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
            expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            await page.evaluate(() => {
                window.requests[1].resolve({ results: ['New'] });
                window.requests[0].resolve({ results: ['Old'], showMore: true });
            });
            await expect(page.getByRole('option')).toHaveText(['New']);
        });

        test('ignores stale rejection while the latest search remains loading', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                getResults: window.getResults,
                debounce: 0,
            }));
            await page.getByRole('combobox').fill('old');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.getByRole('combobox').fill('new');
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
            await page.evaluate(() => window.requests[0].reject(new Error('Stale')));
            await expect(page.getByRole('status')).toHaveText('Loading..');
            await page.evaluate(() => window.requests[1].resolve({ results: ['New'] }));
            await expect(page.getByRole('option')).toHaveText(['New']);
        });

        for (const method of ['hide', 'dispose', 'disable']) {
            test(`cancels pending work on ${method} and ignores its result`, async ({ page }) => {
                await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                    getResults: window.getResults,
                    debounce: 0,
                    minSearch: 0,
                }).show());
                await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
                await page.evaluate((method) => {
                    $('#tags').tagsinput(method);
                    window.requests[0].resolve({ results: ['Late'] });
                }, method);
                await expect(page.locator('.tagsinput-menu')).toHaveCount(0);
                expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
                expect(await page.evaluate(() => window.requests[0].request.signal.aborted)).toBe(true);
            });
        }

        test('preserves thenable cancellation and tolerates a throwing cancel callback', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                debounce: 0,
                minSearch: 0,
                getResults: () => ({
                    then(resolve) {
                        window.requests.push({ resolve, cancelled: false });
                    },
                    cancel() {
                        window.requests[0].cancelled = true;
                        throw new Error('Cancellation failed');
                    },
                }),
            }).show());
            await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(1);
            await page.evaluate(() => {
                $('#tags').tagsinput('hide');
                window.requests[0].resolve({ results: ['Late'] });
            });
            await expect(page.locator('.tagsinput-menu')).toHaveCount(0);
            expect(await page.evaluate(() => window.requests[0].cancelled)).toBe(true);
        });
    });

    test.describe('pagination', () => {
        test.use({ mockClock: true });

        test('uses raw offsets while deduplicating results across pages', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                getResults: window.getResults,
                debounce: 0,
                minSearch: 0,
                maxHeight: '40px',
            }).show());
            await page.clock.runFor(1);
            await page.evaluate(() => window.requests[0].resolve({ results: ['Apple', 'Apple', 'Banana'], showMore: true }));
            await expect(page.getByRole('option')).toHaveText(['Apple', 'Banana']);
            await page.getByRole('listbox').evaluate((node) => {
                $.setScrollY(node, $.height(node, { boxSize: $.SCROLL_BOX }));
                $.triggerEvent(node, 'scroll', { bubbles: false, cancelable: false });
                $.triggerEvent(node, 'scroll', { bubbles: false, cancelable: false });
            });
            await page.clock.runFor(251);
            expect(await page.evaluate(() => window.requests.length)).toBe(2);
            expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(3);
            expect(await page.evaluate(() => {
                const [first, next] = window.requests.map(({ request }) => request.signal);
                return first !== next && !first.aborted && !next.aborted;
            })).toBe(true);
            await page.evaluate(() => window.requests[1].resolve({ results: ['Banana', 'Cherry'] }));
            await expect(page.getByRole('option')).toHaveText(['Apple', 'Banana', 'Cherry']);
        });

        test.describe('automatic pagination', () => {
            test('fills a short menu and stops when an empty page claims more results', async ({ page }) => {
                await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                    getResults: window.getResults,
                    debounce: 0,
                    minSearch: 0,
                }).show());
                await page.clock.runFor(1);
                await page.evaluate(() => window.requests[0].resolve({ results: ['Banana'], showMore: true }));
                await page.clock.runFor(251);
                expect(await page.evaluate(() => window.requests.length)).toBe(2);
                expect(await page.evaluate(() => window.requests[1].request.offset)).toBe(1);
                await page.evaluate(() => window.requests[1].resolve({ results: [], showMore: true }));
                await page.clock.runFor(1000);
                await expect(page.getByRole('option')).toHaveText(['Banana']);
                expect(await page.evaluate(() => window.requests.length)).toBe(2);
            });
        });
    });

    test.describe('debounce', () => {
        test.use({ mockClock: true });

        test('coalesces rapid typing into one request for the latest term', async ({ page }) => {
            await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                getResults: window.getResults,
                debounce: 250,
            }));
            await page.getByRole('combobox').fill('B');
            await page.getByRole('combobox').fill('Ba');
            await page.getByRole('combobox').fill('Banana');
            await page.clock.runFor(249);
            expect(await page.evaluate(() => window.requests.length)).toBe(0);
            await page.clock.runFor(1);
            expect(await page.evaluate(() => window.requests.length)).toBe(1);
            expect(await page.evaluate(() => window.requests[0].request.term)).toBe('Banana');
        });

        for (const action of ['clear', 'hide', 'dispose']) {
            test(`cancels a queued search on ${action}`, async ({ page }) => {
                await page.evaluate(() => UI.TagsInput.init($.findOne('#tags'), {
                    getResults: window.getResults,
                    debounce: 250,
                }));
                await page.getByRole('combobox').fill('Banana');
                if (action === 'clear') {
                    await page.getByRole('combobox').fill('');
                } else {
                    await page.evaluate((action) => $('#tags').tagsinput(action), action);
                }
                await page.clock.runFor(1000);
                expect(await page.evaluate(() => window.requests.length)).toBe(0);
            });
        }
    });
});
