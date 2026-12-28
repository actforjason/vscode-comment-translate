import { marked, Renderer } from "marked";
import { unescape } from "querystring";
import { detectLanguage } from "../lang";
import { Position, Range, TextDocument } from "vscode";
import { translateManager } from "../translate/manager";


const he = require("he");

marked.setOptions({
    mangle: false,
    headerIds: false
});

let renderer: Renderer = new Renderer();
renderer.heading = function (text, level) {
    return `${"#".repeat(level)} ${text}\n`;
};

renderer.code = function (code, language) {
    return `\n${"```" + language}\n${code}\n\`\`\`\n`;
};

renderer.link = function (href, title, text) {
    title = title ? ` "${title}"` : "";
    return `[${text}](${href}${title})`;
};

renderer.image = function (href, title, text) {
    return `![${text}](${href}  "${title}")`;
};

renderer.blockquote = function (quote) {
    return `> ${quote}`;
};

renderer.strong = function (text) {
    return " **" + text + "** ";
};
renderer.hr = function () {
    return "\n---\n";
};

renderer.em = function (text) {
    return "*" + text + "*";
};

renderer.html = function (html) {
    return he.decode(html);
};
renderer.codespan = function (text) {
    return "`" + he.decode(text) + "`";
};
renderer.br = function () {
    return "\n";
};

const LIST_ITEM_SEPARATOR = "\0CT_LIST_ITEM\0";

renderer.list = function (body, ordered, start) {
    const items = body
        .split(LIST_ITEM_SEPARATOR)
        .map((item) => item.trim())
        .filter(Boolean);

    if (ordered) {
        const startNum = typeof start === "number" ? start : 1;
        return items.map((item, idx) => `${startNum + idx}. ${item}`).join("\n") + "\n\n";
    }

    return items.map((item) => "- " + item).join("\n") + "\n\n";
};

renderer.listitem = function (text) {
    // 合并列表项内部的软换行，避免被误拆成多个列表项，同时保留嵌套子列表换行
    const normalized = text.replace(/\n(?!\s*(?:[-*+]|\d+\.)\s)/g, " ").trim();
    return `${normalized}${LIST_ITEM_SEPARATOR}`;
};
renderer.paragraph = function (text) {
    return text + "\n\n";
};

/**
 * Determines whether an HTML string contains visible content.
 * Returns false for HTML comments, self-closing non-visual tags (br, hr, meta, link, etc.),
 * and empty/whitespace-only content.
 * Returns true for tags with visible text or visual elements (img, video, etc.).
 */
export function hasVisibleHtmlContent(html: string): boolean {
    const trimmed = html.trim();

    // HTML comments like <!-- ... --> are not visible
    if (/^<!--[\s\S]*?-->$/.test(trimmed)) {
        return false;
    }

    // Non-visual self-closing or void tags (no visible rendering)
    const nonVisualVoidTags = /^<\s*\/?\s*(br|hr|meta|link|wbr|col|base|area|source|track|param|input)(\s[^>]*)?\s*\/?\s*>$/i;
    if (nonVisualVoidTags.test(trimmed)) {
        return false;
    }

    // Visual self-closing tags like <img>, <video>, <embed>, <iframe>, <object> are visible
    const visualSelfClosingTags = /^<\s*(img|video|audio|embed|iframe|object|canvas|svg|picture)(\s[^>]*)?\s*\/?\s*>$/i;
    if (visualSelfClosingTags.test(trimmed)) {
        return true;
    }

    // For paired tags, strip all HTML tags and check if there's visible text remaining
    const textContent = trimmed.replace(/<[^>]*>/g, "").trim();
    return textContent.length > 0;
}

export interface IMarkdownOptions {
    excludeCode?: boolean;
}

interface IProtectedUnit {
    masked: string;
    codes: string[];
    token: any;
    slotIndex: number;
}

function protectInlineCode(text: string): { masked: string; codes: string[] } {
    const codes: string[] = [];
    // Protect fenced-style double/single backtick inline code spans with neutral placeholders
    const masked = text.replace(/(`+)([^`]|(?<!`)\1(?!`))+?\1/g, (match) => {
        const placeholder = `⟦${codes.length}⟧`;
        codes.push(match);
        return placeholder;
    });
    return { masked, codes };
}

function restoreInlineCode(text: string, codes: string[]): string {
    let restored = text;
    for (let i = 0; i < codes.length; i += 1) {
        const placeholderRe = new RegExp(`⟦\\s*${i}\\s*⟧`, "g");
        restored = restored.replace(placeholderRe, codes[i]);
    }
    return restored;
}

function isTranslatableContainer(token: any): boolean {
    if (token.type === "paragraph" || token.type === "heading") {
        return typeof token.text === "string";
    }
    // In marked, tight list items hold a block-level `text` token with child `tokens`
    if (token.type === "text" && Array.isArray(token.tokens) && typeof token.text === "string") {
        return true;
    }
    return false;
}

export async function getMarkdownTextValue(markStr: string, options?: IMarkdownOptions) {
    let skipTranslate = false;
    const tokens = marked.lexer(markStr);

    marked.walkTokens(tokens, (token) => {
        // Skip translation only when HTML contains visible content (e.g. <div>text</div>, <img>).
        // Invisible HTML like comments (<!-- -->) or non-visual tags (<br>, <hr>, <meta>) are preserved as-is.
        if (token.type === "html" && hasVisibleHtmlContent(token.raw)) {
            skipTranslate = true;
        }
    });

    if (skipTranslate) {
        return { result: markStr, hasTranslated: false };
    }

    const units: IProtectedUnit[] = [];
    const textArr: string[] = [];
    const detectedCache = new Map<string, string>();

    async function getDetected(text: string): Promise<string> {
        if (!detectedCache.has(text)) {
            detectedCache.set(text, await detectLanguage(text));
        }
        return detectedCache.get(text)!;
    }

    // Collect block-level translatable units so sentences stay intact (preserving context for NMT)
    const candidateTokens: any[] = [];
    marked.walkTokens(tokens, (token) => {
        if (isTranslatableContainer(token)) {
            candidateTokens.push(token);
        }
    });

    let hasTranslated = false;

    for (const token of candidateTokens) {
        const rawText = unescape(token.text).replace(/\s*\n\s*/g, " ").trim();
        if (!rawText || rawText.indexOf('$(') === 0) {
            continue;
        }

        const { masked, codes } = protectInlineCode(rawText);
        // Strip placeholders only for language detection so code identifiers do not skew CLD3
        const detectSample = masked.replace(/⟦\d+⟧/g, " ").trim();
        if (detectSample) {
            const detected = await getDetected(detectSample);
            if (translateManager.opts.to?.indexOf(detected) === 0) {
                continue;
            }
        }

        hasTranslated = true;
        const slotIndex = textArr.length;
        textArr.push(masked);
        units.push({ masked, codes, token, slotIndex });
    }

    let translateError: string | null = null;
    let emptyResponse = false;

    if (textArr.length > 0) {
        const raw = await translateManager.translate(textArr.join("\n"));
        if (!raw || !raw.trim()) {
            emptyResponse = true;
            translateError = "翻译结果为空（请检查当前翻译源、网络或代理）";
        } else {
            // textArr contains only non-empty single-line units, so drop blank lines inserted by LLMs
            const translated = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
            for (const unit of units) {
                let piece: string;
                if (unit.slotIndex >= translated.length) {
                    translateError = translateError || `译文行数不匹配（原文 ${textArr.length} 行，译文 ${translated.length} 行）`;
                    piece = "";
                } else if (!translated[unit.slotIndex]?.trim()) {
                    translateError = translateError || `第 ${unit.slotIndex + 1} 行译文为空（原文 ${textArr.length} 行，译文 ${translated.length} 行）`;
                    piece = "";
                } else {
                    piece = restoreInlineCode(translated[unit.slotIndex], unit.codes);
                }
                unit.token.text = piece;
                unit.token.tokens = piece ? marked.Lexer.lexInline(piece) : [];
            }
        }
    }

    if (emptyResponse && translateError) {
        return { result: `**Translate Error**: ${translateError}`, hasTranslated: true };
    }

    const activeRenderer = options?.excludeCode
        ? Object.assign(Object.create(renderer), {
            code() {
                return "";
            },
            hr() {
                return "";
            }
        })
        : renderer;

    let result = marked.parser(tokens, { renderer: activeRenderer });
    result = removeTrailingNewlines(result);
    if (options?.excludeCode) {
        result = result.replace(/^(\s*[-*_]{3,}\s*)+/, "").trim();
    }
    if (translateError) {
        result = `${result}\n\n> ${translateError}`.trim();
    }
    return { result, hasTranslated };
}

function removeTrailingNewlines(result: string): string {
    if (result.endsWith('\n\n')) {
        return result.slice(0, -2);
    }
    return result;
}


export async function compileMarkdown(document: TextDocument, position: Position) {

    let text = document.lineAt(position).text;

    let { hasTranslated, result: translatedText } = await getMarkdownTextValue(text);
    let range = new Range(position.line, 0, position.line, text.length);

    return { hasTranslated, translatedText, range };
}
