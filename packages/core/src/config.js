// Every game-specific name lives here, so a Deadlock patch that renames a class or field is a one-line fix.

export const TICK_RATE = 64;

export const CLASSES = {
    gameRules: 'CCitadelGameRulesProxy',
    controller: 'CCitadelPlayerController',
    observerPawn: 'CCitadelObserverPawn',
    soulBag: 'CCitadel_Pickup_SoulBag',
    idol: 'CCitadelItemPickupIdol',
    idolReturn: 'CCitadelIdolReturnTrigger',
    goldenIdolAbility: 'CCitadel_Ability_GoldenIdol',
};

export const FIELDS = {
    gameStartTime: 'm_pGameRules.m_flGameStartTime',
    matchClockTick: 'm_pGameRules.m_nMatchClockUpdateTick',
    matchClockSeconds: 'm_pGameRules.m_flMatchClockAtLastUpdate',
    gamePaused: 'm_pGameRules.m_bGamePaused',
    name: 'm_iszPlayerName',
    steamId: 'm_steamID',
    team: 'm_iTeamNum',
    hero: 'm_nHeroID',
    heroPawn: 'm_hHeroPawn',
    originalLane: 'm_nOriginalLaneAssignment',
    observerTarget: 'm_pObserverServices.m_hObserverTarget',
    gold: 'm_iGold',
    netWorth: 'm_iGoldNetWorth',
    bagReward: 'm_iGoldReward',
    bagActive: 'm_bActive',
};

// Teams 2 and 3 are the two sides; 1 = spectators.
// Verified: team 2 = Amber (The Hidden King), team 3 = Sapphire (The Archmother): the entity in
// m_pGameRules.m_hTowerAmber (the Amber Patron, CNPC_Boss_Tier3) has m_iTeamNum 2.
// Producers can rename them from the control page (e.g. to the tournament team names).
export const PLAYER_TEAMS = [2, 3];
export const DEFAULT_TEAM_NAMES = { 2: 'Hidden King', 3: 'Archmother' };

// CurrencyChanged.currencySource value for a soul-bag pickup (verified in tests).
export const CURRENCY_SOURCE_SOUL_BAG = 36;
// CurrencyChanged.currencySource value for the souls a dying player loses into their bag (negative delta).
export const CURRENCY_SOURCE_DEATH_LOSS = 9;

// Bag matching windows, in ticks (see docs/broadcast-stream.md, section 5).
export const BAG_MATCH_WINDOW = 96;      // ~1.5 s
export const BAG_MATCH_LOOKBACK = 8;
// A bag times out about 3 minutes after it drops (observed 180 s). A bag that vanishes unclaimed sooner was
// removed by the game (e.g. the match ended): it did not expire, so it stays "on ground" (unclaimed).
export const BAG_EXPIRE_MIN_SECONDS = 170;
// Dropper match when no exact soul fall is found: accept a fall within max(MIN, FRACTION x bag).
// Covers drops merged with passive income in the same update (894 bag, -892 on the victim).
export const DROP_TOLERANCE_MIN = 10;
export const DROP_TOLERANCE_FRACTION = 0.02;
// Bags first seen within this many ticks of the first entity snapshot already existed: not new drops.
export const BASELINE_TICKS = 64;

export const DEFAULT_CDN_BASE = 'http://dist1-ord1.steamcontent.com/tv';
