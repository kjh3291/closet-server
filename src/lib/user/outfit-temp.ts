// ⚠️ 임시 구현 — src/recommend 의 recommend() (담당: 서종혁)가 들어오면 이 파일을 지우고 그쪽을 부른다.
// 함수 모양 제안: kjh3291/closet-project#7. A4 라우트는 이 파일의 selectOutfit·bandMessage만 부르므로 교체 지점은 여기 하나다.
//
// 규칙 (설계 3.5 "의복 선택"):
//  · OUTER: 그 구간에 맞는 아우터 중 사용자 선호 스타일 순서대로 먼저 맞는 것 → 없으면 아무 아우터(id 순 첫 번째)
//  · TOP·BOTTOM·ACC: 그 구간에 맞는 첫 번째(id 순) 의복
//  · 맞는 옷이 없으면 item_id·name null (예: B4~B6 소품)
//  · owned는 옷장 보유 여부 표시일 뿐 고르는 데 쓰지 않는다

import type { BandCode } from "@/lib/feel";

export type Slot = "OUTER" | "TOP" | "BOTTOM" | "ACC";
export const SLOTS: readonly Slot[] = ["OUTER", "TOP", "BOTTOM", "ACC"];

export type Cloth = { id: string; name: string; slot: string; style: string; bands: string[] };

/** openapi OutfitItem */
export type OutfitItem = { slot: Slot; item_id: string | null; name: string | null; owned: boolean };

export function selectOutfit(
  band: BandCode,
  styles: readonly string[],
  clothes: readonly Cloth[],
  owned: ReadonlySet<string>,
): OutfitItem[] {
  const sorted = [...clothes].sort((a, b) => a.id.localeCompare(b.id));
  return SLOTS.map((slot) => {
    const fits = sorted.filter((c) => c.slot === slot && c.bands.includes(band));
    let pick: Cloth | undefined;
    if (slot === "OUTER") {
      for (const style of styles) {
        pick = fits.find((c) => c.style === style);
        if (pick) break;
      }
    }
    pick ??= fits[0];
    return pick
      ? { slot, item_id: pick.id, name: pick.name, owned: owned.has(pick.id) }
      : { slot, item_id: null, name: null, owned: false };
  });
}

/** 구간별 한 줄 안내 (앱 화면에 그대로 보인다) */
const MESSAGES: Record<BandCode, string> = {
  B1: "매우 추워요. 두꺼운 패딩에 비니까지 단단히 챙겨요.",
  B2: "추워요. 패딩에 목도리를 둘러요.",
  B3: "쌀쌀해요. 코트에 목도리를 챙겨요.",
  B4: "선선해요. 가벼운 아우터를 걸쳐요.",
  B5: "조금 서늘해요. 얇은 겉옷 하나면 충분해요.",
  B6: "따뜻해요. 가볍게 입어도 괜찮아요.",
};

/** 기온 데이터가 없을 때(NONE) 안내 */
export const NO_DATA_MESSAGE = "지금은 주변 기온 정보가 없어요. 잠시 후 다시 확인해 주세요.";

export function bandMessage(band: BandCode): string {
  return MESSAGES[band];
}
