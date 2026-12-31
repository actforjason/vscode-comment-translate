import {
    CancellationToken,
    commands,
    Diagnostic,
    Disposable,
    ExtensionContext,
    Hover,
    languages,
    MarkdownString,
    Position,
    Range,
    TextDocument,
    window,
    workspace,
} from "vscode";
import { getConfig } from "../configuration";
import { ShortLive } from "../util/short-live";
import { /* client,*/  outputChannel } from "../extension";
import { compileBlock } from "../syntax/compile";
import { compileMarkdown, getMarkdownTextValue } from "../syntax/marked";
import { ICommentBlock } from "../interface";
import { createComment } from "../syntax/Comment";
import { createHoverMarkdownString } from "./hoverUtil";
import { HoverRegistration } from "./hoverRegistration";
import { getHoverWarmupPositions, hasNativeHoverContent } from "./hoverWarmup";

export let shortLive = new ShortLive<{ uri: string; line: number }>(
    (prev, curr) => prev.uri === curr.uri && Math.abs(prev.line - curr.line) <= 1,
    800
);

export let manualHoverLive = new ShortLive<{ uri: string; line: number }>(
    (prev, curr) => prev.uri === curr.uri && Math.abs(prev.line - curr.line) <= 1,
    2000
);

export function triggerManualHover(uri: string, line: number) {
    manualHoverLive.add({ uri, line });
}
let last: Map<string, Range> = new Map();

let working: Set<string> = new Set();

async function commentProvideHover(
    document: TextDocument,
    position: Position,
    _token: CancellationToken,
    canLanguages: string[],
): Promise<Hover | null> {
    const uri = document.uri.toString();

    const concise = getConfig<boolean>("hover.concise");
    const nearShow = getConfig<boolean>("hover.nearShow");



    let block: ICommentBlock | null = selectionContains(uri, position);
    let res: { md: MarkdownString, header: MarkdownString } | undefined;
    let range: Range | undefined;

    const isManual = manualHoverLive.isLive({ uri, line: position.line });
    if (!block) {
        if (concise && !isManual && !shortLive.isLive({ uri, line: position.line })) {
            return null;
        }

        if (canLanguages.includes(document.languageId)) {
            try {
                let comment = await createComment();
                block = await comment.getComment(document, position);
            } catch (e) {
                //@ts-ignore
                outputChannel.append("\n" + e.message);
            }

            if (!block && document.languageId !== "markdown") {
                return null;
            }
        }

        if (!block && document.languageId === "markdown") {
            let { translatedText, range: MarkdwonRange } = await compileMarkdown(document, position);
            res = createHoverMarkdownString(
                translatedText,
                '',
                uri,
                MarkdwonRange,
                document,
                ''
            );
            range = MarkdwonRange;
        }
    }


    const enablePrefix = getConfig<boolean>("hover.commentPrefix");
    if (enablePrefix && block && block.range) {
        const prefixEnd = block.range.start.translate(0, 2);
        const prefixRange = new Range(block.range.start, prefixEnd);
        if (prefixRange.contains(position)) {
            // 前缀区域已由装饰器自带 hoverMessage 展示，此处返回 null 规避重复叠加
            return null;
        }
    }

    if (block) {
        const translatedBlock = await compileBlock(block, document.languageId);
        const { translatedText, translateLink, humanizeText } = translatedBlock;
        range = block.range;
        res = createHoverMarkdownString(
            translatedText,
            humanizeText,
            uri,
            range,
            document,
            translateLink
        );
    }

    if (!res) return null;
    if (!range) return null;

    let showRange = range;
    if (nearShow) {
        const nearRange = new Range(
            new Position(position.line, Math.max(position.character - 10, 0)),
            new Position(position.line, position.character + 10)
        );
        showRange = range.intersection(nearRange) || showRange;
    }

    const hover = new Hover([res.header, res.md], showRange);
    last.set(uri, range);
    return hover;
}

async function translateTypeLanguageProvideHover(
    document: TextDocument,
    position: Position,
    _token: CancellationToken,
    canLanguages: string[]
): Promise<Hover | null> {

    // Return null if the current document does not support type language
    if (canLanguages.indexOf(document.languageId) < 0) return null;

    // translateTypeLanguage的开关，默认开启
    const typeLanguae = getConfig<boolean>("hover.content");
    if (!typeLanguae) return null;

    const isManual = manualHoverLive.isLive({ uri: document.uri.toString(), line: position.line });
    const concise = getConfig<boolean>("hover.concise");
    if (concise && !isManual && !shortLive.isLive({ uri: document.uri.toString(), line: position.line })) {
        return null;
    }

    const res = await requestNativeHovers(document, position);
    // let targetLanguage = getConfig<string>('targetLanguage', userLanguage);

    // let contents:{tokens:IMarkdownReplceToken[]}[] = [];
    let contentTasks: Promise<{ result: string; hasTranslated: boolean }>[] =
        [];
    let range: Range | undefined;

    res.forEach((hover) => {
        range = range || hover.range;
        hover.contents.forEach(async (c) => {
            // TODO 先全量翻译,后续特殊场景定制优化
            let markdownText: string;
            // let tokens:IMarkdownReplceToken[];
            if (typeof c === "string") {
                markdownText = c;
            } else {
                markdownText = c.value;
            }
            contentTasks.push(getMarkdownTextValue(markdownText, { excludeCode: true }));
        });
    });

    let translateds = await Promise.all(contentTasks);

    let markdownStrings: MarkdownString[] = [];
    let i = 0;
    // 仅保留真正翻译过的片段，排除未翻译的重复代码签名块
    res.forEach((hover) => {
        for (let j = 0; j < hover.contents.length; j += 1) {
            if (translateds[i].hasTranslated === true && translateds[i].result.trim().length > 0) {
                let md = new MarkdownString(translateds[i].result, true);
                md.isTrusted = true;
                markdownStrings.push(md);
            }
            i += 1;
        }
    });

    if (markdownStrings.length > 0) {
        return new Hover(markdownStrings, range);
    }
    return null;
}

async function diagnosticsProvideHover(
    document: TextDocument,
    position: Position
): Promise<Hover | null> {
    const isManual = manualHoverLive.isLive({ uri: document.uri.toString(), line: position.line });
    const concise = getConfig<boolean>("hover.concise");
    if (concise && !isManual && !shortLive.isLive({ uri: document.uri.toString(), line: position.line })) {
        return null;
    }

    const diagnostics: Diagnostic[] = languages.getDiagnostics(document.uri);
    const contentTasks: Promise<{ result: string; hasTranslated: boolean }>[] =
        [];
    const filteredDiagnostics: Diagnostic[] = [];

    let range: Range | undefined;
    diagnostics.forEach((diagnostic) => {
        if (diagnostic.range.contains(position)) {
            range = range || diagnostic.range;
            contentTasks.push(getMarkdownTextValue(diagnostic.message));
            filteredDiagnostics.push(diagnostic);
        }
    });

    const translateds = await Promise.all(contentTasks);
    const markdownStrings: MarkdownString[] = [];
    translateds.forEach((translated, index) => {
        if (!translated.hasTranslated) return;
        let diagnostic = filteredDiagnostics[index];

        let codeText: string = "";
        if (
            typeof diagnostic.code === "string" ||
            typeof diagnostic.code === "number"
        ) {
            codeText = `${diagnostic.code}`;
        } else if (
            diagnostic.code &&
            diagnostic.code.value &&
            diagnostic.code.target
        ) {
            codeText = `[${diagnostic.code.value}](${diagnostic.code.target})`;
        }

        if (codeText) {
            codeText = `(${codeText})`;
        }
        const sourceText = `\`${diagnostic.source}\`${codeText}`;
        const md = new MarkdownString(translated.result + sourceText, true);
        md.isTrusted = true;
        markdownStrings.push(md);
    });

    if (markdownStrings.length > 0) {
        return new Hover(markdownStrings, range);
    }

    return null;
}

function getHoverId(document: TextDocument, position: Position) {
    return `${document.uri.toString()}-${position.line}-${position.character}`;
}

// Suppress our provider only at the requested position, including during background warmup.
async function requestNativeHovers(document: TextDocument, position: Position): Promise<Hover[]> {
    const hoverId = getHoverId(document, position);
    working.add(hoverId);
    try {
        return await commands.executeCommand<Hover[]>(
            "vscode.executeHoverProvider",
            document.uri,
            position
        ) || [];
    } finally {
        working.delete(hoverId);
    }
}

export function registerHover(
    context: ExtensionContext,
    canLanguages: string[] = []
) {
    let session = createHoverSession(canLanguages);
    context.subscriptions.push(
        new Disposable(() => session.dispose()),
        workspace.onDidChangeConfiguration(event => {
            if (['hover.position', 'hover.enabled', 'hover.content'].some(key =>
                event.affectsConfiguration(`commentTranslate.${key}`))) {
                session.dispose();
                session = createHoverSession(canLanguages);
            }
        })
    );
}

function createHoverSession(canLanguages: string[]): Disposable {
    const top = getConfig<'top' | 'bottom'>('hover.position', 'bottom') === 'top';
    // 顶部模式使用精确语言匹配；底部模式恢复通配选择器，不进行预热或抢占注册顺序。
    const selector = top ? ['*', ...canLanguages] : '*';
    const registration = new HoverRegistration(() => languages.registerHoverProvider(
        selector,
        {
            async provideHover(document, position, token) {
                const uri = document.uri.toString();
                const isManual = manualHoverLive.isLive({ uri, line: position.line });

                // hover开关配置，对typelanguage生效。若为手动快捷键触发，则豁免已关闭状态
                const open = getConfig<boolean>("hover.enabled");
                if (!open && !isManual) return null;

                let hoverId = getHoverId(document, position);
                // 如果已经当前Hover进行中，则忽略本次请求
                if (working.has(hoverId)) {
                    return null;
                }

                let [typeLanguageHover, commentHover, diagnosticsHover] =
                    await Promise.all([
                        translateTypeLanguageProvideHover(
                            document,
                            position,
                            token,
                            canLanguages,
                        ),
                        commentProvideHover(document, position, token, canLanguages),
                        diagnosticsProvideHover(document, position),
                    ]);
                if (top && typeLanguageHover && !token.isCancellationRequested) {
                    registration.refreshAfterHover(document.languageId);
                }
                return mergeHovers(
                    commentHover,
                    diagnosticsHover,
                    typeLanguageHover
                );
            },
        }
    ));
    if (!top) return registration;

    const prewarm = (document: TextDocument, position: Position) => {
        if (document.isClosed || !canLanguages.includes(document.languageId)) return;
        if (!getConfig<boolean>("hover.enabled") || !getConfig<boolean>("hover.content")) return;
        let attempt = 0;
        void registration.prewarm(document.languageId, async () => {
            if (document.isClosed) return false;
            if (!getConfig<boolean>("hover.enabled") || !getConfig<boolean>("hover.content")) return false;
            const lines = Array.from({ length: Math.min(document.lineCount, 100) }, (_, line) => document.lineAt(line).text);
            // Include the cursor line even when it is outside the bounded initial scan.
            if (position.line >= lines.length && position.line < document.lineCount) {
                const word = document.getWordRangeAtPosition(position);
                if (word && !working.has(getHoverId(document, word.start))) {
                    const hovers = await requestNativeHovers(document, word.start);
                    if (hasNativeHoverContent(hovers)) return true;
                }
            }
            const candidates = getHoverWarmupPositions(lines, position);
            if (candidates.length === 0) return false;
            const candidate = candidates[attempt++ % candidates.length];
            const probe = new Position(candidate.line, candidate.character);
            if (working.has(getHoverId(document, probe))) return false;
            const hovers = await requestNativeHovers(document, probe);
            return hasNativeHoverContent(hovers);
        }).catch(error => {
            outputChannel.appendLine(`[Hover prewarm] ${document.languageId}: ${String(error)}`);
        });
    };

    const subscriptions = [
        registration,
        workspace.onDidOpenTextDocument(document => prewarm(document, new Position(0, 0))),
        window.onDidChangeActiveTextEditor(editor => {
            if (editor) prewarm(editor.document, editor.selection.active);
        })
    ];
    const editor = window.activeTextEditor;
    if (editor) prewarm(editor.document, editor.selection.active);
    return Disposable.from(...subscriptions);
}

function selectionContains(
    url: string,
    position: Position
): ICommentBlock | null {
    let editor = window.activeTextEditor;
    //有活动editor，并且打开文档与请求文档一致时处理请求
    if (editor && editor.document.uri.toString() === url) {
        //类型转换
        let selection = editor.selections.find((selection) => {
            return !selection.isEmpty && selection.contains(position);
        });

        if (selection) {
            return {
                range: selection,
                comment: editor.document.getText(selection),
            };
        }
    }

    return null;
}

export function lastHover(uri: string) {
    return last.get(uri);
}

function mergeHovers(...hovers: (Hover | null)[]): Hover | null {
    const filteredHovers = hovers.filter((hover) => hover !== null) as Hover[];
    const firstHover = filteredHovers.shift();
    if (!firstHover) return null;

    filteredHovers.forEach((hover) => {
        firstHover.contents = firstHover.contents.concat(hover.contents);
    });

    return firstHover;
}


// function createHoverMarkdownString is moved to hoverUtil.ts
