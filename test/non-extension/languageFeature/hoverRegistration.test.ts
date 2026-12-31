import { HoverRegistration } from '../../../src/languageFeature/hoverRegistration';

describe('HoverRegistration', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    function setup(attempts = 1) {
        const registrations: { dispose: jest.Mock }[] = [];
        const register = jest.fn(() => {
            const registration = { dispose: jest.fn() };
            registrations.push(registration);
            return registration;
        });
        const controller = new HoverRegistration(register, { attempts, retryDelayMs: 400 });
        return { controller, register, registrations };
    }

    test('registers initially, then refreshes only after the current hover yields', () => {
        const { controller, register, registrations } = setup();
        expect(register).toHaveBeenCalledTimes(1);
        controller.refreshAfterHover('typescript');
        expect(registrations[0].dispose).not.toHaveBeenCalled();
        jest.runOnlyPendingTimers();
        expect(registrations[0].dispose).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(2);
        expect(registrations[1].dispose).not.toHaveBeenCalled();
        controller.dispose();
    });

    test('never repeatedly refreshes for the same language', () => {
        const { controller, register } = setup();
        controller.refreshAfterHover('typescript');
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('refreshes for another language when its provider becomes available', () => {
        const { controller, register, registrations } = setup();
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        controller.refreshAfterHover('python');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(3);
        expect(registrations[1].dispose).toHaveBeenCalledTimes(1);
        controller.dispose();
    });

    test('coalesces simultaneous requests for multiple languages', () => {
        const { controller, register } = setup();
        controller.refreshAfterHover('typescript');
        controller.refreshAfterHover('python');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(2);
        controller.refreshAfterHover('python');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('cancels a pending refresh on disposal and ignores later requests', () => {
        const { controller, register, registrations } = setup();
        controller.refreshAfterHover('typescript');
        controller.dispose();
        controller.refreshAfterHover('python');
        jest.runOnlyPendingTimers();
        controller.dispose();
        expect(register).toHaveBeenCalledTimes(1);
        expect(registrations[0].dispose).toHaveBeenCalledTimes(1);
    });

    test('disposes the replacement registration on shutdown', () => {
        const { controller, registrations } = setup();
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        controller.dispose();
        controller.dispose();
        expect(registrations[0].dispose).toHaveBeenCalledTimes(1);
        expect(registrations[1].dispose).toHaveBeenCalledTimes(1);
    });

    test('prewarms native providers before re-registering', async () => {
        const { controller, register, registrations } = setup();
        let complete!: (value: boolean) => void;
        const prepare = jest.fn(() => new Promise<boolean>(resolve => { complete = resolve; }));
        const pending = controller.prewarm('typescript', prepare);
        await Promise.resolve();
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(1);
        complete(true);
        await pending;
        expect(registrations[0].dispose).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('deduplicates concurrent warmups and skips completed languages', async () => {
        const { controller, register } = setup();
        const prepare = jest.fn(async () => true);
        const first = controller.prewarm('typescript', prepare);
        expect(controller.prewarm('typescript', prepare)).toBe(first);
        await first;
        await controller.prewarm('typescript', prepare);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(2);
        await controller.prewarm('python', prepare);
        expect(prepare).toHaveBeenCalledTimes(2);
        expect(register).toHaveBeenCalledTimes(3);
        controller.dispose();
    });

    test('allows retry after a failed native request', async () => {
        const { controller, register } = setup();
        const prepare = jest.fn<Promise<boolean>, []>()
            .mockRejectedValueOnce(new Error('provider not ready'))
            .mockResolvedValueOnce(true);
        await expect(controller.prewarm('typescript', prepare)).rejects.toThrow('provider not ready');
        expect(register).toHaveBeenCalledTimes(1);
        await controller.prewarm('typescript', prepare);
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('allows retry when warmup is skipped for a closed document or busy position', async () => {
        const { controller, register } = setup();
        const prepare = jest.fn<Promise<boolean>, []>()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true);
        await controller.prewarm('typescript', prepare);
        expect(register).toHaveBeenCalledTimes(1);
        await controller.prewarm('typescript', prepare);
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('does not re-register when an in-flight warmup completes after disposal', async () => {
        const { controller, register } = setup();
        let complete!: (value: boolean) => void;
        const pending = controller.prewarm('typescript', () => new Promise<boolean>(resolve => { complete = resolve; }));
        await Promise.resolve();
        controller.dispose();
        complete(true);
        await pending;
        expect(register).toHaveBeenCalledTimes(1);
    });

    test('does not start a queued warmup after disposal', async () => {
        const { controller, register } = setup();
        const prepare = jest.fn(async () => true);
        const pending = controller.prewarm('typescript', prepare);
        controller.dispose();
        await pending;
        await controller.prewarm('python', prepare);
        expect(prepare).not.toHaveBeenCalled();
        expect(register).toHaveBeenCalledTimes(1);
    });

    test('retains the post-hover fallback even after a successful warmup', async () => {
        const { controller, register } = setup();
        await controller.prewarm('typescript', async () => true);
        expect(register).toHaveBeenCalledTimes(2);
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(3);
        controller.refreshAfterHover('typescript');
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(3);
        controller.dispose();
    });

    test('coalesces a scheduled post-hover refresh with a completed warmup', async () => {
        const { controller, register } = setup();
        controller.refreshAfterHover('typescript');
        await controller.prewarm('typescript', async () => true);
        expect(register).toHaveBeenCalledTimes(2);
        jest.runOnlyPendingTimers();
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('retries empty warmups until native Python hover is ready', async () => {
        const { controller, register } = setup(3);
        const prepare = jest.fn<Promise<boolean>, []>()
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce(true);
        const pending = controller.prewarm('python', prepare);
        await jest.advanceTimersByTimeAsync(0);
        expect(register).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(800);
        await pending;
        expect(prepare).toHaveBeenCalledTimes(3);
        expect(register).toHaveBeenCalledTimes(2);
        await controller.prewarm('python', prepare);
        expect(prepare).toHaveBeenCalledTimes(3);
        controller.dispose();
    });

    test('bounds empty retries without marking the language warmed', async () => {
        const { controller, register } = setup(3);
        const prepare = jest.fn(async () => false);
        const pending = controller.prewarm('python', prepare);
        await jest.advanceTimersByTimeAsync(1200);
        await pending;
        expect(prepare).toHaveBeenCalledTimes(3);
        expect(register).toHaveBeenCalledTimes(1);
        await controller.prewarm('python', async () => true);
        expect(register).toHaveBeenCalledTimes(2);
        controller.dispose();
    });

    test('cancels pending retry timers on disposal', async () => {
        const { controller, register } = setup(3);
        const prepare = jest.fn(async () => false);
        const pending = controller.prewarm('python', prepare);
        await jest.advanceTimersByTimeAsync(0);
        expect(prepare).toHaveBeenCalledTimes(1);
        controller.dispose();
        await pending;
        await jest.advanceTimersByTimeAsync(1200);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(register).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    test('defaults to five warmup attempts with 400ms between retries', async () => {
        const register = jest.fn(() => ({ dispose: jest.fn() }));
        const controller = new HoverRegistration(register);
        const prepare = jest.fn(async () => false);
        const pending = controller.prewarm('python', prepare);
        await jest.advanceTimersByTimeAsync(0);
        expect(prepare).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(399);
        expect(prepare).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(prepare).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(1200);
        await pending;
        expect(prepare).toHaveBeenCalledTimes(5);
        await jest.advanceTimersByTimeAsync(4000);
        expect(prepare).toHaveBeenCalledTimes(5);
        expect(register).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
        controller.dispose();
    });
});
