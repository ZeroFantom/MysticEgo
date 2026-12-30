import type {AvatarMood} from './AvatarStage';
// Mood is an explicit visual hint; heuristic fallback is not a psychological diagnosis.
export function inferVisualMood(text:string):AvatarMood {
 const lower=text.toLocaleLowerCase('ru');
 if(/ура|рад|отличн|поздрав|прекрасн|happy|great/.test(lower))return 'happy';
 if(/жаль|груст|сожале|печаль|sorry|sad/.test(lower))return 'sad';
 if(/сердит|злит|раздраж|angry/.test(lower))return 'angry';
 if(/невероят|удив|сюрприз|wow/.test(lower))return 'surprised';
 return 'neutral';
}
export {useAvatarVoice} from './voice/useAvatarVoice.ts';
export {createMusicInput,useMusicBeat} from './musicBeat.ts';
