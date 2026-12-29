import { commands, ExtensionContext, lm, QuickPickItem, window } from "vscode";
import { getConfig, getConfiguration } from "../configuration";
import { clearTranslateCache } from "../translate/manager";
import { triggerManualHover } from "../languageFeature/hover";
import { changeTargetLanguage, changeTranslateSource, openOutputPannel, toggleBrowseMode, toggleEnableHover, toggleMultiLineMerge, toggleTempBrowseMode } from "./changeTargetLanguage";
import { quickTranslationCommand, selectAllComment, selectAllText, translateAllComment, translateAllText, translateTerminalForCopilotChatCommand } from "./file";
import { nameVariableCommand, replaceRange, replaceSelections } from "./replaceSelections";
import { addSelection, clipboard, selectLastHover } from "./select";

export async function showHoverCommand() {
    const editor = window.activeTextEditor;
    if (!editor) return;

    const pos = editor.selection.active;
    triggerManualHover(editor.document.uri.toString(), pos.line);
    await commands.executeCommand('editor.action.showHover');
}

export async function selectCopilotModelCommand() {
    const models = await lm.selectChatModels({ vendor: 'copilot' });
    const allModels = models.length > 0 ? models : await lm.selectChatModels();
    if (allModels.length === 0) {
        window.showWarningMessage('No available Copilot/language models found.');
        return;
    }

    const current = getConfig<string>('copilot.model', '');
    const items: (QuickPickItem & { modelId: string })[] = [
        {
            label: current ? '自动选择 (Auto / Default)' : '$(check) 自动选择 (Auto / Default)',
            description: '',
            detail: '优先使用 auto，否则取首个可用模型',
            modelId: ''
        },
        ...allModels.map(m => ({
            label: (current === m.id || current === m.family) ? `$(check) ${m.name}` : m.name,
            description: m.id,
            detail: `vendor: ${m.vendor} | family: ${m.family} | version: ${m.version}`,
            modelId: m.id
        }))
    ];

    const picked = await window.showQuickPick(items, {
        placeHolder: '选择用于翻译的 Copilot 模型'
    });
    if (!picked) return;

    await getConfiguration().update('copilot.model', picked.modelId, true);
    window.showInformationMessage(
        picked.modelId
            ? `Copilot 翻译模型已切换为: ${picked.modelId}`
            : 'Copilot 翻译模型已切换为: 自动选择'
    );
}

export async function clearTranslateCacheCommand() {
    const cleared = await clearTranslateCache();
    window.showInformationMessage(`已清理翻译缓存（持久化条目: ${cleared}）。`);
}

export function registerCommands(context: ExtensionContext) {
    context.subscriptions.push(
        commands.registerCommand('commentTranslate.select', selectLastHover),
        commands.registerCommand('commentTranslate._addSelection', addSelection),
        commands.registerCommand('commentTranslate.selectAllText', selectAllText),
        commands.registerCommand('commentTranslate.translateAllText', translateAllText),
        commands.registerCommand('commentTranslate.selectAllComment', selectAllComment),
        commands.registerCommand('commentTranslate.translateAllComment', translateAllComment),
        commands.registerCommand('commentTranslate.clipboard', clipboard), // delete
        commands.registerCommand('commentTranslate._replaceRange', replaceRange),
        commands.registerCommand('commentTranslate.replaceSelections', replaceSelections), // add context
        commands.registerCommand('commentTranslate._toggleMultiLineMerge', toggleMultiLineMerge),
        commands.registerCommand('commentTranslate.changeTranslateSource', changeTranslateSource),
        commands.registerCommand('commentTranslate.selectCopilotModel', selectCopilotModelCommand),
        commands.registerCommand('commentTranslate.clearCache', clearTranslateCacheCommand),
        commands.registerCommand('commentTranslate._openOutputPannel', openOutputPannel),
        commands.registerCommand('commentTranslate.toggleEnableHover', toggleEnableHover),
        commands.registerCommand('commentTranslate.toggleBrowseMode', toggleBrowseMode), // add keyboard
        commands.registerCommand('commentTranslate.toggleDocumentBrowseMode', toggleTempBrowseMode), // add keyboard & add context
        commands.registerCommand('commentTranslate.openDocumentBrowseMode', toggleTempBrowseMode), // add keyboard & add context
        commands.registerCommand('commentTranslate.closeDocumentBrowseMode', toggleTempBrowseMode), // add keyboard & add context
        commands.registerCommand('commentTranslate.changeTargetLanguage', changeTargetLanguage),
        commands.registerCommand('commentTranslate.translateForCopilotChat', quickTranslationCommand), // add context
        commands.registerCommand('commentTranslate.translateTerminalForCopilotChat', translateTerminalForCopilotChatCommand),
        commands.registerCommand('commentTranslate.nameVariable', nameVariableCommand), // add keyboard
        commands.registerCommand('commentTranslate.showHover', showHoverCommand),
    );
}
