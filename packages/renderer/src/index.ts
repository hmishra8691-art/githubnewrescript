/**
 * @rescript/renderer — THE question renderer.
 *
 * One implementation, two surfaces: the respondent runtime renders a survey
 * with it, and the Studio's Live Question Canvas renders the question being
 * programmed with it. There is deliberately no second "editor renderer" — the
 * whole point is that what the programmer builds against and what the
 * respondent answers are the same component tree, so they cannot drift.
 *
 * Consumers must also load the stylesheet:
 *
 *     import "@rescript/renderer/questions.css";
 *
 * It styles rendered question content only (no page reset, no app chrome), and
 * everything in it is themed through the --rs-* custom properties.
 */
export { QuestionRenderer, ctxOf, optionsClass, gridColumnsStyle, useOptionFilter, OTHER, EXCLUSIVE } from "./QuestionRenderer";
export type { QRProps } from "./QuestionRenderer";
export { programmerCardClass, autoPunchCss, HiddenQuestionHead, ProgrammerFoot, HIDDEN_BANNER_TEXT, HIDDEN_FOOTER_TEXT, type ProgrammerView } from "./programmerView";
export { UxLayer, uxElements } from "./UxLayer";
export type { UxLayerProps, UxAskFrames, UxFrameAnswer, UxScriptIssue, UxTrace, UxTimingSnapshot } from "./UxLayer";
export { LogicFrameHost, logicFrameDoc, type LogicRunRequest, type LogicRunAnswer } from "./logicFrame";
/*
 * Re-exported from the engine, where the table now lives: the lint needs the
 * same facts and the engine is the layer both the renderer and the Studio sit
 * on. The names stay importable from here, because "what does this renderer
 * read" is a question you ask the renderer package.
 */
export { COLUMN_RENDERERS, IMAGE_RENDERERS, ORIENTATION_RENDERERS, CELL_COLUMN_RENDERERS, OPTION_SEARCH_RENDERERS, rendererKey, honoursColumns, drawsOptionImages, honoursOrientation, readsCellColumns, offersOptionSearch } from "@rescript/engine";
export { MediaEmbed, SafeImage } from "./Media";
export { SpeechInputButton, speechInputAvailable, SpeechCell, SpeechServiceContext, type SpeechService } from "./SpeechInput";
export { LiveTranscriptPanel, useLiveCaptioning, type LiveTranscriptLine, type CaptioningState } from "./LiveTranscript";
export { LiveStage, MicIcon, CamIcon, type LiveStageTile } from "./LiveStage";
export { stageLayout, galleryColumns, nextSpeaker, readStagePrefs, DEFAULT_STAGE_PREFS, type StageTile, type StagePrefs, type StageLayout, type StageMode } from "./liveStageCore";
export { VoiceDock, type VoiceDockProps } from "./VoiceDock";
export { insertSpoken, voiceField, voiceLang, voiceProblem } from "./voiceDockCore";
export { startLiveCaptions, liveCaptionsAvailable, type LiveCaptions, type CaptionState } from "./liveCaptions";
export { readAloudAvailable, spokenText, speechLangFor, speak, stopSpeaking, useReadAloud } from "./ReadAloud";
export { variantRenderers, registerVariantRenderer } from "./variants/registry";
export { anchor, cellAnchor, parseCellId, CELL_SEP } from "./authoring";
export type { AuthoringAnchor, AuthoringElementKind } from "./authoring";
export { VoiceConsole } from "./voice/VoiceConsole";
export type { VoiceConsoleProps } from "./voice/VoiceConsole";
export { speakSegments, useSpeaker } from "./voice/speaker";
export { registerVoiceProvider, ttsProvider, sttProvider, browserTts, browserStt, chooseVoice } from "./voice/providers";
export type { TtsProvider, SttProvider, VoiceInfo, SpeakOptions, SttResult, SttSession } from "./voice/providers";
export { QuestionAudio } from "./QuestionAudio";
export { brandingVars, widthModeClass, brandingClasses, pageThemeVars, brandingResponsiveCss, backgroundLayers, safeCssValue, safeImageUrl, SHADOWS } from "./branding";

export { MediaGateContext, useMediaHold, useMediaGateState, type MediaGate } from "./mediaGate";
export { showOptionPopup, announceSelection } from "./optionPopup";
/* assessments (ported 2026-10-29): the respondent's results report, rendered from the server's score */
export { AssessmentReport, type AssessmentReportProps } from "./AssessmentReport";
export { ProgressIndicator } from "./ProgressIndicator";
export { GamificationHud } from "./Gamification";
/* S5b (TE-06): the native popup, for the Runner's optional idle prompt */
export { openUxPopup } from "./uxPopup";
export { ReviewPanel } from "./ReviewPanel";
export { progressModel, STEP_DOTS_MAX, type ProgressModel, type ProgressPosition, type ProgressStyle } from "./progress";
export { TaskStepContext, createTaskStepHost, taskPagingOf, useTaskPager, type TaskStepHost, type TaskStepper, type TaskPaging } from "./taskPager";
