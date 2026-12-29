
import { getMarkdownTextValue } from "../../../src/syntax/marked";
import { translateManager } from "../../../src/translate/manager";
import { marked } from "marked";
import { getFixtureFile } from "../mocks";

jest.mock("../../../src/translate/manager", () => {
    return {
        translateManager: {
            translate: jest.fn(),
            link: jest.fn(),
            opts: {
                to: 'en'
            }
        }
    }
});



describe("Marked", () => {

    test("Use flourite to determine whether text is programming code", async () => {
        (translateManager.translate as jest.Mock).mockResolvedValueOnce("你好，世界")

        const code = await getMarkdownTextValue('1. hello world');

        expect(code.hasTranslated).toBe(true);
        expect(code.result).toBe('1. 你好，世界');
    });

    test("Use marked to get the text value", async () => {

        let code = await getFixtureFile("live-share-public-preview.md");
        let tokens = marked.lexer(code);

        expect(tokens.length).toBeGreaterThan(0);
    });




});


describe("HTML visibility in markdown", () => {

    beforeEach(() => {
        jest.clearAllMocks();
        translateManager.opts.to = 'zh-CN';
    });

    afterEach(() => {
        translateManager.opts.to = 'en';
    });

    test("should translate markdown with invisible HTML comment", async () => {
        const input = `All other classes in this module are considered implementation details.  \n(Also note that HelpFormatter and RawDescriptionHelpFormatter are only  \nconsidered public as object names -- the API of the formatter objects is  \nstill considered an implementation detail.)\n<!--moduleHash:-1594644963-->`;

        (translateManager.translate as jest.Mock).mockResolvedValueOnce(
            "本模块中的所有其他类都被视为实现细节。\n（还要注意，HelpFormatter 和 RawDescriptionHelpFormatter 仅\n被视为公共对象名称——格式化程序对象的 API\n仍被视为实现细节。）"
        );

        const result = await getMarkdownTextValue(input);

        expect(result.hasTranslated).toBe(true);
        expect(translateManager.translate).toHaveBeenCalled();
    });

    test("should skip translation when HTML has visible content", async () => {
        const input = `Some text\n<div>visible content</div>`;

        const result = await getMarkdownTextValue(input);

        expect(result.hasTranslated).toBe(false);
        expect(result.result).toBe(input);
        expect(translateManager.translate).not.toHaveBeenCalled();
    });

    test("should translate markdown with only HTML comment tags like <!-- -->", async () => {
        const input = `Hello world\n<!-- this is a comment -->`;

        (translateManager.translate as jest.Mock).mockResolvedValueOnce("你好世界");

        const result = await getMarkdownTextValue(input);

        expect(result.hasTranslated).toBe(true);
        expect(translateManager.translate).toHaveBeenCalled();
    });

    test("should skip translation for self-closing HTML tags with attributes", async () => {
        const input = `Some text\n<img src="test.png" alt="test image"/>`;

        const result = await getMarkdownTextValue(input);

        expect(result.hasTranslated).toBe(false);
        expect(result.result).toBe(input);
    });

    test("should translate markdown with non-visible HTML tags like <br>, <hr>, <meta>", async () => {
        const input = `Hello world\n<br>\n<hr>`;

        (translateManager.translate as jest.Mock).mockResolvedValueOnce("你好世界");

        const result = await getMarkdownTextValue(input);

        expect(result.hasTranslated).toBe(true);
        expect(translateManager.translate).toHaveBeenCalled();
    });
});

describe("List rendering and translation fallback", () => {

    beforeEach(() => {
        jest.clearAllMocks();
        translateManager.opts.to = 'zh-CN';
    });

    afterEach(() => {
        translateManager.opts.to = 'en';
    });

    test("should not split soft-wrapped unordered list items into extra bullets", async () => {
        const input = [
            "- First item with",
            "  wrapped line.",
            "- Second item with `code` and",
            "  another wrapped line."
        ].join("\n");

        (translateManager.translate as jest.Mock).mockImplementationOnce(async (text: string) => text);

        const result = await getMarkdownTextValue(input);
        const bullets = result.result.split("\n").filter((line) => line.startsWith("- "));

        expect(bullets).toHaveLength(2);
        expect(bullets[0]).toBe("- First item with wrapped line.");
        expect(bullets[1]).toBe("- Second item with `code` and another wrapped line.");
    });

    test("should translate list item with inline code as a single sentence using placeholders", async () => {
        const input = "- Declarative `SubAgent` specs inherit the top-level `interrupt_on`\n  config by default.";

        (translateManager.translate as jest.Mock).mockImplementationOnce(async (text: string) => {
            expect(text).toBe("Declarative ⟦0⟧ specs inherit the top-level ⟦1⟧ config by default.");
            return "声明式 ⟦ 0 ⟧ 规格默认继承顶级 ⟦1⟧ 配置。";
        });

        const result = await getMarkdownTextValue(input);
        expect(result.result).toBe("- 声明式 `SubAgent` 规格默认继承顶级 `interrupt_on` 配置。");
    });

    test("should preserve sequential numbering for ordered lists", async () => {
        const input = [
            "1. First item",
            "   wrapped line.",
            "2. Second item"
        ].join("\n");

        (translateManager.translate as jest.Mock).mockImplementationOnce(async (text: string) => text);

        const result = await getMarkdownTextValue(input);
        expect(result.result).toBe("1. First item wrapped line.\n2. Second item");
    });

    test("should report reason instead of duplicating original text when translation is empty", async () => {
        const input = "Declarative `SubAgent` specs inherit config.";

        (translateManager.translate as jest.Mock).mockResolvedValueOnce("");

        const result = await getMarkdownTextValue(input);
        expect(result.hasTranslated).toBe(true);
        expect(result.result).toBe("**Translate Error**: 翻译结果为空（请检查当前翻译源、网络或代理）");
        expect(result.result).not.toContain("Declarative");
    });

    test("should append line mismatch reason when translated lines are fewer than source", async () => {
        const input = "First line\n\nSecond line";

        (translateManager.translate as jest.Mock).mockResolvedValueOnce("第一行");

        const result = await getMarkdownTextValue(input);
        expect(result.hasTranslated).toBe(true);
        expect(result.result).toContain("第一行");
        expect(result.result).toContain("译文行数不匹配（原文 2 行，译文 1 行）");
        expect(result.result).not.toContain("Second line");
    });

    test("should ignore blank lines inserted by LLM between paragraphs", async () => {
        const input = "First `a`\n\nSecond `b` and `c`\n\nThird `d`";

        (translateManager.translate as jest.Mock).mockResolvedValueOnce(
            "第一 ⟦0⟧\n\n第二 ⟦0⟧ 和 ⟦1⟧\n\n第三 ⟦0⟧"
        );

        const result = await getMarkdownTextValue(input);
        expect(result.hasTranslated).toBe(true);
        expect(result.result).toBe("第一 `a`\n\n第二 `b` 和 `c`\n\n第三 `d`");
        expect(result.result).not.toContain("译文为空");
    });

    test("should preserve line breaks when lines end with sentence punctuation and trailing spaces", async () => {
        const input = [
            "Only use InMemorySaver for debugging.  ",
            "For production install postgres.  ",
            "If using deployment, no checkpointer is needed."
        ].join("\n");

        (translateManager.translate as jest.Mock).mockImplementationOnce(async (text: string) => {
            expect(text.split("\n")).toHaveLength(3);
            return [
                "仅将 InMemorySaver 用于调试。",
                "生产环境请安装 postgres。",
                "如果使用部署，则无需指定检查点器。"
            ].join("\n");
        });

        const result = await getMarkdownTextValue(input);
        expect(result.result).toBe(
            "仅将 InMemorySaver 用于调试。  \n生产环境请安装 postgres。  \n如果使用部署，则无需指定检查点器。"
        );
    });
});

describe("Marked", () => {
    type TokenWithRange = marked.Token & {
        range: {
            start: { line: number, column: number },
            end: { line: number, column: number }
        };
    }

    function calculatePosition(markdown: string, index: number) {
        const lines = markdown.slice(0, index).split('\n');
        const line = lines.length - 1;
        const column = lines[line].length;
        return { line, column };
    }

    function lexerWithRange(markdown: string): { tokenRanges: TokenWithRange[], tokens: marked.Token[] } {
        const tokens = marked.lexer(markdown);
        let currentIndex = 0;


        const calculateTokens = (tokens: marked.Token[]): TokenWithRange[] => {
            return tokens.map(token => {
                let tokenRange: TokenWithRange = token as TokenWithRange;
                const tokenLength = token.raw.length;
                const startPosition = calculatePosition(markdown, currentIndex);
                const endPosition = calculatePosition(markdown, currentIndex + tokenLength);
                tokenRange.range = { start: startPosition, end: endPosition };
                currentIndex += tokenLength;

                // 递归处理子 tokens
                // @ts-ignore
                // if (token.tokens) {
                //     const parentIndex = currentIndex - tokenLength;
                //     // @ts-ignore
                //     tokenRange.tokens = calculateTokens(token.tokens);
                //     // 更新子 token 的 range
                //     // @ts-ignore
                //     tokenRange.tokens.forEach(subToken => {
                //         subToken.range.start.line += startPosition.line;
                //         subToken.range.start.column += startPosition.column;
                //         subToken.range.end.line += startPosition.line;
                //         subToken.range.end.column += startPosition.column;
                //     });
                // }

                return tokenRange;
            });
        };

        return { tokenRanges: calculateTokens(tokens), tokens };
    }

    it("Test lexerWithRange", async () => {
        // 示例用法


        let markdownText = await getFixtureFile("live-share-public-preview.md");

        const { tokenRanges, tokens } = lexerWithRange(markdownText);
        expect(tokenRanges.length).toBe(tokens.length);
        expect(tokens.length).toBeGreaterThan(0);
    });



});
