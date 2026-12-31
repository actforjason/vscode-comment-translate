import { commands, Disposable, ExtensionContext, Hover, languages, Position, TextDocument, window, workspace } from 'vscode';
import { getConfig } from '../../../src/configuration';
import { registerHover } from '../../../src/languageFeature/hover';
import { getMarkdownTextValue } from '../../../src/syntax/marked';

jest.mock('vscode', () => {
    class MockDisposable {
        private disposed = false;
        constructor(private readonly callback: () => void) {}
        dispose() {
            if (!this.disposed) {
                this.disposed = true;
                this.callback();
            }
        }
        static from(...items: { dispose(): void }[]) {
            return new MockDisposable(() => items.forEach(item => item.dispose()));
        }
    }
    return {
        Disposable: MockDisposable,
        Position: class { constructor(public line: number, public character: number) {} },
        Hover: class { constructor(public contents: unknown[], public range?: unknown) {} },
        MarkdownString: class { constructor(public value: string) {} },
        commands: { executeCommand: jest.fn() },
        languages: { registerHoverProvider: jest.fn(), getDiagnostics: jest.fn(() => []) },
        workspace: { onDidChangeConfiguration: jest.fn(), onDidOpenTextDocument: jest.fn() },
        window: { activeTextEditor: undefined, onDidChangeActiveTextEditor: jest.fn() },
    };
});
jest.mock('../../../src/configuration', () => ({ getConfig: jest.fn() }));
jest.mock('../../../src/extension', () => ({ outputChannel: { appendLine: jest.fn(), append: jest.fn() } }));
jest.mock('../../../src/syntax/compile', () => ({ compileBlock: jest.fn() }));
jest.mock('../../../src/syntax/marked', () => ({
    compileMarkdown: jest.fn(),
    getMarkdownTextValue: jest.fn(async () => ({ result: '译文', hasTranslated: true })),
}));
jest.mock('../../../src/syntax/Comment', () => ({
    createComment: jest.fn(async () => ({ getComment: jest.fn(async () => null) })),
}));
jest.mock('../../../src/languageFeature/hoverUtil', () => ({ createHoverMarkdownString: jest.fn() }));

describe('hover position configuration', () => {
    let settings: Record<string, unknown>;
    let context: ExtensionContext;
    let providerDisposals: jest.Mock[];
    let openDisposals: jest.Mock[];
    let editorDisposals: jest.Mock[];
    const document = {
        languageId: 'python', isClosed: false, lineCount: 1,
        uri: { toString: () => 'file:///test.py' },
        lineAt: () => ({ text: 'import os' }),
    } as unknown as TextDocument;
    const native = [{ contents: [{ value: 'module os' }] }] as Hover[];
    const token = { isCancellationRequested: false } as Parameters<import('vscode').HoverProvider['provideHover']>[2];

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        settings = { 'hover.enabled': true, 'hover.content': true };
        context = { subscriptions: [] } as unknown as ExtensionContext;
        providerDisposals = [];
        openDisposals = [];
        editorDisposals = [];
        (window as unknown as { activeTextEditor: unknown }).activeTextEditor = undefined;
        jest.mocked(getConfig).mockImplementation((key: string, fallback?: unknown) => (settings[key] ?? fallback) as never);
        jest.mocked(languages.registerHoverProvider).mockImplementation(() => {
            const dispose = jest.fn();
            providerDisposals.push(dispose);
            return new Disposable(dispose);
        });
        jest.mocked(workspace.onDidChangeConfiguration).mockImplementation(() => new Disposable(() => {}));
        jest.mocked(workspace.onDidOpenTextDocument).mockImplementation(() => {
            const dispose = jest.fn();
            openDisposals.push(dispose);
            return new Disposable(dispose);
        });
        jest.mocked(window.onDidChangeActiveTextEditor).mockImplementation(() => {
            const dispose = jest.fn();
            editorDisposals.push(dispose);
            return new Disposable(dispose);
        });
        jest.mocked(commands.executeCommand).mockReset().mockResolvedValue(native);
    });

    afterEach(() => {
        context.subscriptions.forEach(item => item.dispose());
        jest.useRealTimers();
    });

    function setActiveEditor() {
        (window as unknown as { activeTextEditor: unknown }).activeTextEditor = {
            document, selection: { active: new Position(0, 7) }, selections: [],
        };
    }

    function change(key: string, value: unknown) {
        settings[key] = value;
        jest.mocked(workspace.onDidChangeConfiguration).mock.calls[0][0]({
            affectsConfiguration: (name: string) => name === `commentTranslate.${key}`,
        } as import('vscode').ConfigurationChangeEvent);
    }

    test('defaults to bottom without subscribing to warmup events or issuing background requests', async () => {
        setActiveEditor();
        registerHover(context, ['python']);
        await jest.advanceTimersByTimeAsync(2000);
        expect(languages.registerHoverProvider).toHaveBeenCalledWith('*', expect.anything());
        expect(workspace.onDidOpenTextDocument).not.toHaveBeenCalled();
        expect(window.onDidChangeActiveTextEditor).not.toHaveBeenCalled();
        expect(commands.executeCommand).not.toHaveBeenCalled();
    });

    test('top warms up native hover without translating its result', async () => {
        settings['hover.position'] = 'top';
        setActiveEditor();
        registerHover(context, ['python']);
        await jest.advanceTimersByTimeAsync(0);
        expect(languages.registerHoverProvider).toHaveBeenCalledWith(['*', 'python'], expect.anything());
        expect(commands.executeCommand).toHaveBeenCalledTimes(1);
        expect(getMarkdownTextValue).not.toHaveBeenCalled();
        expect(languages.registerHoverProvider).toHaveBeenCalledTimes(2);
    });

    test('switching from bottom to top starts warmup immediately', async () => {
        setActiveEditor();
        registerHover(context, ['python']);
        change('hover.position', 'top');
        await jest.advanceTimersByTimeAsync(0);
        expect(providerDisposals[0]).toHaveBeenCalledTimes(1);
        expect(commands.executeCommand).toHaveBeenCalledTimes(1);
        expect(languages.registerHoverProvider).toHaveBeenLastCalledWith(['*', 'python'], expect.anything());
    });

    test('switching to bottom cancels retries and removes warmup listeners', async () => {
        settings['hover.position'] = 'top';
        setActiveEditor();
        jest.mocked(commands.executeCommand).mockResolvedValue([]);
        registerHover(context, ['python']);
        await jest.advanceTimersByTimeAsync(0);
        expect(commands.executeCommand).toHaveBeenCalledTimes(1);
        change('hover.position', 'bottom');
        await jest.advanceTimersByTimeAsync(3000);
        expect(openDisposals[0]).toHaveBeenCalledTimes(1);
        expect(editorDisposals[0]).toHaveBeenCalledTimes(1);
        expect(commands.executeCommand).toHaveBeenCalledTimes(1);
        expect(languages.registerHoverProvider).toHaveBeenCalledTimes(2);
        expect(languages.registerHoverProvider).toHaveBeenLastCalledWith('*', expect.anything());
        expect(jest.getTimerCount()).toBe(0);
    });

    test('an in-flight top warmup cannot re-register after switching to bottom', async () => {
        settings['hover.position'] = 'top';
        setActiveEditor();
        let complete!: (value: Hover[]) => void;
        jest.mocked(commands.executeCommand).mockImplementation(() => new Promise(resolve => { complete = resolve; }) as never);
        registerHover(context, ['python']);
        await jest.advanceTimersByTimeAsync(0);
        change('hover.position', 'bottom');
        complete(native);
        await jest.advanceTimersByTimeAsync(0);
        expect(languages.registerHoverProvider).toHaveBeenCalledTimes(2);
        expect(languages.registerHoverProvider).toHaveBeenLastCalledWith('*', expect.anything());
    });

    test('bottom still translates native hover but does not re-register afterwards', async () => {
        registerHover(context, ['python']);
        const provider = jest.mocked(languages.registerHoverProvider).mock.calls[0][1];
        const result = await provider.provideHover(document, new Position(0, 7), token);
        expect(result).not.toBeNull();
        expect(getMarkdownTextValue).toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(0);
        expect(languages.registerHoverProvider).toHaveBeenCalledTimes(1);
    });

    test('disabled hover prevents top warmup, enabling it starts warmup', async () => {
        settings['hover.position'] = 'top';
        settings['hover.enabled'] = false;
        setActiveEditor();
        registerHover(context, ['python']);
        await jest.advanceTimersByTimeAsync(0);
        expect(commands.executeCommand).not.toHaveBeenCalled();
        change('hover.enabled', true);
        await jest.advanceTimersByTimeAsync(0);
        expect(commands.executeCommand).toHaveBeenCalledTimes(1);
    });
});
