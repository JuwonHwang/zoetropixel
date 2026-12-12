// "Random pick" on the start form: the app combines a subject, a setting and a mood drawn at random into a description.
// Asking the agent to pick at random returned nearly the same few subjects every time
// (15 of 20 runs were a small mossy frog, turtle or lantern), so the choice and the wording are made here, with no agent call.
// Edit the lists to change what can come up; every entry is equally likely. Each entry is [English, Korean].

// Mostly things that can walk or attack, since the animation stage offers idle · walk · run · attack · hit · down
export const SUBJECTS = [
	// people
	["knight", "기사"], ["archer", "궁수"], ["wizard", "마법사"], ["thief", "도둑"], ["samurai", "사무라이"], ["pirate", "해적"], ["astronaut", "우주비행사"],
	["chef", "요리사"], ["mail carrier", "집배원"], ["firefighter", "소방관"], ["miner", "광부"], ["ninja", "닌자"], ["cowboy", "카우보이"], ["field medic", "위생병"],
	["street musician", "거리 악사"], ["gardener", "정원사"], ["detective", "탐정"], ["scientist", "과학자"], ["deep-sea diver", "심해 잠수부"], ["skateboarder", "스케이트보더"],
	// creatures
	["slime", "슬라임"], ["goblin", "고블린"], ["skeleton warrior", "해골 전사"], ["ghost", "유령"], ["stone golem", "돌 골렘"], ["young dragon", "어린 용"],
	["treasure-chest mimic", "보물상자 미믹"], ["mushroom creature", "버섯 괴물"], ["werewolf", "늑대인간"], ["giant bat", "거대 박쥐"], ["cyclops", "외눈 거인"], ["imp", "꼬마 악마"],
	// animals
	["cat", "고양이"], ["dog", "개"], ["fox", "여우"], ["bear", "곰"], ["penguin", "펭귄"], ["owl", "부엉이"], ["frog", "개구리"],
	["turtle", "거북이"], ["crab", "게"], ["rabbit", "토끼"], ["horse", "말"], ["boar", "멧돼지"], ["octopus", "문어"], ["beetle", "딱정벌레"],
	// machines
	["robot", "로봇"], ["drone", "드론"], ["walking mech", "보행 메카"], ["tank", "탱크"], ["hover bike", "호버 바이크"], ["submarine", "잠수함"],
];
// English: a phrase that follows the subject. Korean: a modifier that precedes it
export const SETTINGS = [
	["from a medieval fantasy world", "중세 판타지 세계의"], ["from a science-fiction future", "SF 미래 세계의"], ["in a cyberpunk city", "사이버펑크 도시의"],
	["in a post-apocalyptic wasteland", "종말 이후 황무지의"], ["in a modern city", "현대 도시의"], ["in the Wild West", "서부 개척 시대의"],
	["from a steampunk world", "스팀펑크 세계의"], ["from under the sea", "바닷속의"], ["in the desert", "사막의"], ["in the Arctic", "북극의"],
	["in the jungle", "정글의"], ["in a haunted house", "흉가의"], ["in a candy land", "사탕 나라의"], ["on a space station", "우주 정거장의"],
	["from the Stone Age", "석기 시대의"], ["from feudal Japan", "전국 시대 일본의"],
];
export const MOODS = [
	["cheerful", "명랑한"], ["menacing", "위협적인"], ["sleepy", "졸린"], ["proud", "당당한"], ["sneaky", "음흉한"],
	["clumsy", "어설픈"], ["elegant", "우아한"], ["battle-worn", "전투에 지친"], ["tiny and cute", "작고 귀여운"], ["huge and heavy", "크고 육중한"],
];

// rng: () => number in [0, 1), Math.random by default (tests pass their own)
export function drawPick(rng = Math.random) {
	const one = (list) => list[Math.floor(rng() * list.length)];
	return { subject: one(SUBJECTS), setting: one(SETTINGS), mood: one(MOODS) };
}
// "a sleepy scientist in a cyberpunk city" · "사이버펑크 도시의 졸린 과학자"
export function phrase({ subject, setting, mood }, lang) {
	if (lang === "ko") return `${setting[1]} ${mood[1]} ${subject[1]}`;
	return `${/^[aeiou]/i.test(mood[0]) ? "an" : "a"} ${mood[0]} ${subject[0]} ${setting[0]}`;
}
export const randomBrief = (lang, rng = Math.random) => phrase(drawPick(rng), lang);
