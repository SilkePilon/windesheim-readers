// The bot's pictures ("scenes"): each takes its data and a language and resolves to a PNG
// (1200 px wide) with alt text for the media gallery. Rendered in-process with satori.
export { renderScene } from "./render";
export { questionScene, revealScene, answerScene, type QuestionData, type RevealData, type AnswerData } from "./question";
export { lobbyScene, podiumScene, type LobbyData, type PodiumData } from "./battle";
export { quizResultScene, cardScene, cardsDoneScene, type QuizResultData, type CardData, type CardsDoneData } from "./quiz";
export { nowPlayingScene, listenEndScene, type NowPlayingData, type ListenEndData } from "./listen";
export { profileScene, leaderboardScene, type ProfileData, type LeaderboardData } from "./profile";
export { lessonScene, kmScene, linkedScene, type LessonData, type KmData, type LinkedData } from "./lesson";
export { bannerScene } from "./banner";
export type { Person, Scene, SceneTheme } from "./types";
