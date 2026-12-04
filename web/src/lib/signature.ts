// Signature spells: the ones a Dota watcher knows by shape. Each gets an effect at its real size and length instead of
// the generic shot-and-ring. [shape, radius in world units, seconds it lasts, colour, camera shake 0..1]
//   dome   a standing bubble (Chronosphere, Black Hole, Arena)
//   quake  a shockwave rolling out over the ground, with debris
//   nova   pulses that keep rolling out for the whole channel, with sparks raining inside
//   beam   a tall pillar of light on the target
//   all    a beam on every enemy hero (Thundergod's Wrath)
export type SigShape = "dome" | "quake" | "nova" | "beam" | "all";
export type Sig = [SigShape, number, number, number, number];
export const SIGNATURE: Record<string, Sig> = {
  faceless_void_chronosphere: ["dome", 500, 5, 0x8a6cff, 0.5], enigma_black_hole: ["dome", 420, 4, 0x6a2cff, 0.7], mars_arena_of_blood: ["dome", 550, 5, 0xff5a3a, 0.5],
  disruptor_kinetic_field: ["dome", 350, 3.2, 0x7fc8ff, 0.2], arc_warden_magnetic_field: ["dome", 300, 3.5, 0x9fd0ff, 0.1], disruptor_static_storm: ["nova", 500, 5, 0x9fc0ff, 0.3],
  tidehunter_ravage: ["quake", 1250, 1.7, 0x4fd6c8, 1], earthshaker_echo_slam: ["quake", 700, 1.5, 0xffb060, 1], magnataur_reverse_polarity: ["quake", 430, 1.2, 0xff6a4a, 0.9],
  earthshaker_fissure: ["quake", 300, 1, 0xd9a25a, 0.5], earthshaker_enchant_totem: ["quake", 300, 0.8, 0xffb060, 0.4], centaur_hoof_stomp: ["quake", 315, 0.9, 0xffa25a, 0.5],
  slardar_slithereen_crush: ["quake", 350, 0.9, 0x6ac8ff, 0.5], axe_berserkers_call: ["quake", 315, 0.8, 0xff4a3a, 0.4], elder_titan_echo_stomp: ["quake", 500, 1.2, 0x9fe0d0, 0.6],
  treant_overgrowth: ["quake", 800, 1.6, 0x6adf6a, 0.5], ursa_earthshock: ["quake", 385, 0.8, 0xffa25a, 0.4], gyrocopter_call_down: ["quake", 600, 2.2, 0xff8a3a, 0.8],
  kunkka_ghostship: ["quake", 425, 1.4, 0x7fd0ff, 0.8], kunkka_torrent: ["quake", 225, 1.2, 0x6ac8ff, 0.5], warlock_rain_of_chaos: ["quake", 600, 1.6, 0xff7a2e, 1],
  ancient_apparition_ice_blast: ["quake", 600, 1.5, 0x9fe8ff, 0.7], primal_beast_pulverize: ["quake", 600, 2.3, 0xff8a4a, 0.8], dawnbreaker_solar_guardian: ["quake", 500, 2, 0xffd070, 0.8],
  elder_titan_earth_splitter: ["quake", 900, 3.2, 0xffc070, 0.9], sandking_epicenter: ["nova", 600, 3, 0xd9b36a, 0.6], brewmaster_thunder_clap: ["quake", 400, 0.8, 0xffd27a, 0.4],
  crystal_maiden_freezing_field: ["nova", 810, 6, 0x7fe3ff, 0.3], nevermore_requiem: ["quake", 1000, 1.7, 0xff3030, 0.9], venomancer_poison_nova: ["quake", 830, 1.6, 0x7dff6b, 0.6],
  venomancer_noxious_plague: ["quake", 600, 1.4, 0x7dff6b, 0.4], queenofpain_sonic_wave: ["quake", 700, 1.2, 0xc07cff, 0.7], silencer_global_silence: ["quake", 2400, 1.8, 0xb9c8ff, 0.6],
  phoenix_supernova: ["nova", 1300, 6, 0xffa040, 0.5], death_prophet_exorcism: ["nova", 700, 5, 0x8affc0, 0.2], luna_eclipse: ["nova", 675, 3, 0x9fb8ff, 0.4],
  jakiro_macropyre: ["nova", 520, 4, 0xff7a2e, 0.4], witch_doctor_death_ward: ["nova", 600, 5, 0xc07cff, 0.2], pugna_nether_ward: ["nova", 500, 3, 0x7dff6b, 0.1],
  snapfire_mortimer_kisses: ["nova", 550, 5, 0xff8a3a, 0.5], leshrac_pulse_nova: ["nova", 475, 4, 0x9fd0ff, 0.2], razor_eye_of_the_storm: ["nova", 500, 5, 0x9fc0ff, 0.2],
  lina_laguna_blade: ["beam", 150, 1.1, 0xbfe6ff, 0.6], lion_finger_of_death: ["beam", 150, 1.1, 0xff4040, 0.6], invoker_sun_strike: ["beam", 175, 1.6, 0xffb040, 0.7],
  zuus_lightning_bolt: ["beam", 120, 0.7, 0xcfe0ff, 0.3], zuus_thundergods_wrath: ["all", 150, 1.2, 0xcfe0ff, 0.8], skywrath_mage_mystic_flare: ["beam", 170, 2.4, 0xfff0a0, 0.4],
  leshrac_split_earth: ["quake", 225, 1, 0xd0b0ff, 0.5], necrolyte_reapers_scythe: ["beam", 150, 1.5, 0x7dff8a, 0.6], doom_bringer_doom: ["beam", 160, 2.5, 0xff6a20, 0.5],
  omniknight_guardian_angel: ["beam", 300, 1.6, 0xffe9b0, 0.2], chen_hand_of_god: ["beam", 200, 1.2, 0xffe9b0, 0.2], lich_chain_frost: ["beam", 140, 1, 0x9fe8ff, 0.4],
  obsidian_destroyer_sanity_eclipse: ["quake", 600, 1.3, 0x7fffd0, 0.7], invoker_emp: ["quake", 675, 1.2, 0xb090ff, 0.5], invoker_chaos_meteor: ["quake", 300, 1.6, 0xff7a2e, 0.7],
  invoker_deafening_blast: ["quake", 800, 1.1, 0xd0c0ff, 0.5], void_spirit_resonant_pulse: ["quake", 500, 0.9, 0xc090ff, 0.4], storm_spirit_ball_lightning: ["beam", 120, 0.6, 0xa9c8ff, 0.2],
  bane_fiends_grip: ["beam", 130, 2.5, 0xb07cff, 0.2], pudge_dismember: ["beam", 130, 2.5, 0xff5050, 0.2], legion_commander_duel: ["dome", 220, 4, 0xffb060, 0.3],
  abaddon_borrowed_time: ["beam", 180, 1.2, 0x9fd8ff, 0.2], dazzle_shallow_grave: ["beam", 130, 1.2, 0xffb0e0, 0.1], undying_tombstone: ["quake", 400, 1, 0x9fdf8a, 0.4],
  muerta_pierce_the_veil: ["beam", 200, 1.4, 0x8affc0, 0.4], marci_unleash: ["quake", 350, 0.9, 0xff8ab0, 0.5], pangolier_gyroshell: ["quake", 400, 1, 0xffc070, 0.5],
  sven_gods_strength: ["beam", 200, 1.2, 0xff4040, 0.4], terrorblade_metamorphosis: ["beam", 200, 1.2, 0x9f6cff, 0.3], alchemist_chemical_rage: ["beam", 200, 1.2, 0x9fff5a, 0.3],
  lycan_shapeshift: ["quake", 300, 0.9, 0xff5050, 0.4], night_stalker_darkness: ["quake", 1800, 1.6, 0x5a4cff, 0.5], dragon_knight_elder_dragon_form: ["beam", 220, 1.3, 0xff7a2e, 0.4],
  troll_warlord_battle_trance: ["beam", 180, 1, 0xff5050, 0.3], life_stealer_rage: ["beam", 160, 1, 0xff5050, 0.2], spectre_haunt: ["quake", 1500, 1.5, 0xb07cff, 0.4],
  enigma_midnight_pulse: ["nova", 650, 4, 0x6a2cff, 0.2], dark_seer_vacuum: ["quake", 500, 0.8, 0xc07cff, 0.5], monkey_king_wukongs_command: ["dome", 780, 5, 0xffd27a, 0.4],
  ember_spirit_sleight_of_fist: ["quake", 400, 0.7, 0xff7a2e, 0.3], juggernaut_blade_fury: ["nova", 260, 5, 0xffb060, 0.1], tiny_avalanche: ["quake", 325, 1.2, 0xc8b89a, 0.5],
  windrunner_powershot: ["quake", 200, 0.7, 0xb0ffb0, 0.3], mirana_starfall: ["nova", 650, 1.2, 0xbfd8ff, 0.3], rattletrap_rocket_flare: ["quake", 600, 1, 0xffb060, 0.3],
};
