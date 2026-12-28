
import { ITranslate, ITranslateOptions } from 'comment-translate-manager';
import { LanguageModelChat, LanguageModelChatMessage, lm } from 'vscode';

export class CopilotTranslate implements ITranslate {

    private _model: LanguageModelChat | undefined;

    public maxLen = 1000;
    constructor() { }

    async getModel(): Promise<LanguageModelChat | undefined> {
        if (this._model) {
            return this._model;
        }
        const models = await lm.selectChatModels({ vendor: 'copilot' });
        if (models.length > 0) {
            this._model =
                models.find(m => m.family === 'auto' || m.id.toLowerCase().includes('auto')) ||
                models[0];
            return this._model;
        }
        const allModels = await lm.selectChatModels();
        this._model = allModels[0];
        return this._model;
    }

    async translate(content: string, { to = 'auto' }: ITranslateOptions): Promise<string> {
        const messages = [
            LanguageModelChatMessage.User(
                `Translate to ${to}. Return only translated text with the exact same number of lines. Do not add blank lines. Preserve placeholders like ⟦0⟧ verbatim.`
            ),
            LanguageModelChatMessage.User(content)
        ];

        let model = await this.getModel();
        if (!model) {
            return '';
        }

        const chatResponse = await model.sendRequest(messages, {});
        let texts = [];
        for await (const fragment of chatResponse.text) {
            texts.push(fragment);
        }

        return texts.join('');
    }

    link(content: string, opts: ITranslateOptions): string {
        if (content || opts) { }
        return '';
    }
}
