interface Registration {
    dispose(): void;
}

interface WarmupOptions {
    attempts: number;
    retryDelayMs: number;
}

/** Warm up native providers before the first hover, with a one-time post-hover fallback. */
export class HoverRegistration implements Registration {
    private registration: Registration;
    private readonly refreshedLanguages = new Set<string>();
    private readonly warmedLanguages = new Set<string>();
    private readonly warmups = new Map<string, Promise<void>>();
    private readonly retryTimers = new Map<ReturnType<typeof setTimeout>, () => void>();
    private timer: ReturnType<typeof setTimeout> | undefined;
    private disposed = false;

    constructor(
        private readonly register: () => Registration,
        private readonly warmupOptions: WarmupOptions = { attempts: 5, retryDelayMs: 400 }
    ) {
        this.registration = register();
    }

    prewarm(languageId: string, prepare: () => Promise<boolean>): Promise<void> {
        if (this.disposed || this.warmedLanguages.has(languageId)) return Promise.resolve();
        const pending = this.warmups.get(languageId);
        if (pending) return pending;

        const task = Promise.resolve().then(async () => {
            for (let attempt = 0; attempt < this.warmupOptions.attempts && !this.disposed; attempt++) {
                if (await prepare()) {
                    if (!this.disposed) {
                        this.warmedLanguages.add(languageId);
                        this.refresh();
                    }
                    return;
                }
                if (!this.disposed && attempt + 1 < this.warmupOptions.attempts) {
                    await this.waitForRetry();
                }
            }
        }).finally(() => {
            this.warmups.delete(languageId);
        });
        this.warmups.set(languageId, task);
        return task;
    }

    private waitForRetry(): Promise<void> {
        return new Promise(resolve => {
            const timer = setTimeout(() => {
                this.retryTimers.delete(timer);
                resolve();
            }, this.warmupOptions.retryDelayMs);
            this.retryTimers.set(timer, resolve);
        });
    }

    refreshAfterHover(languageId: string): void {
        if (this.disposed || this.refreshedLanguages.has(languageId)) return;
        this.refreshedLanguages.add(languageId);
        if (this.timer !== undefined) return;

        // Yield until the current hover response has returned; this is not an activation delay.
        this.timer = setTimeout(() => this.refresh(), 0);
    }

    private refresh(): void {
        if (this.disposed) return;
        this.clearTimer();
        this.registration.dispose();
        this.registration = this.register();
    }

    private clearTimer(): void {
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.clearTimer();
        for (const [timer, resolve] of this.retryTimers) {
            clearTimeout(timer);
            resolve();
        }
        this.retryTimers.clear();
        this.registration.dispose();
    }
}
