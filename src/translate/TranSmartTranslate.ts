import { window } from 'vscode';
import { ITranslate, ITranslateOptions } from "comment-translate-manager";

let hasNotifiedShutdown = false;

export class TranSmartTranslate implements ITranslate {
    async translate(_content: string, _options: ITranslateOptions): Promise<string> {
        if (!hasNotifiedShutdown) {
            hasNotifiedShutdown = true;
            window.showWarningMessage('腾讯 TranSmart 翻译服务已关闭，请切换到其他翻译源（如 Google、Bing 或 Copilot）。');
        }
        return '';
    }

    link(content: string, options: ITranslateOptions): string {
        // Useless, transmart is not compatible
        if (content || options) { }
        return `[TranSmart (已关闭)](https://transmart.qq.com)`;
    }

    isSupported?: ((src: string) => true) | undefined;

    maxLen: number = 5000;
}