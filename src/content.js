'use strict';
// Game content: nations, classes, and the four campaigns.
// Stats: Access, Quality, Cost, Equity. Effects: ph = Population Health, hd = Health Dollars.

const STATS = ['Access', 'Quality', 'Cost', 'Equity'];

const NATIONS = [
  {
    id: 'britannia', name: 'Britannia Prime', color: '#3b82f6', start: { ph: 20, hd: 12 },
    system: 'Beveridge / single-payer', real: 'UK, Spain, Cuba', seats: 4,
    blurb: 'Government owns the hospitals and pays the bills through taxes. Free at point of use.',
    mods: { Access: 3, Quality: 1, Cost: 2, Equity: 3 },
    perk: { name: 'Single Payer Leverage', text: 'Once per floor, force a price down: +3 on a Cost check.' },
    curse: { name: 'The Queue', text: 'With under 6 HD, Quality checks roll at disadvantage.' },
  },
  {
    id: 'bismarckia', name: 'Bismarckia', color: '#10b981', start: { ph: 20, hd: 12 },
    system: 'Social insurance', real: 'Germany, Japan, France', seats: 4,
    blurb: 'Employers and workers pay into nonprofit sickness funds. Private providers, tight regulation, universal coverage.',
    mods: { Access: 2, Quality: 3, Cost: 1, Equity: 2 },
    perk: { name: 'Sickness Fund Shield', text: 'Once per floor, reroll a failed check.' },
    curse: { name: 'Payroll Dependency', text: 'Recession events cost double HD.' },
  },
  {
    id: 'libertalia', name: 'Libertalia', color: '#f59e0b', start: { ph: 20, hd: 14 },
    system: 'Market-driven / hybrid', real: 'United States', seats: 4,
    blurb: 'Private insurance for many, government programs for some, a patchwork for the rest. Strong innovation, high prices.',
    mods: { Access: 1, Quality: 3, Cost: -1, Equity: -2 },
    perk: { name: 'Innovation Engine', text: '+2 on Quality and pharma checks. A natural 20 on one is a Breakthrough: +3 PH.' },
    curse: { name: 'Admin Bloat', text: 'Pay 1 HD overhead at the start of every floor. Failed Equity checks cost 1 HD.' },
  },
  {
    id: 'pocketland', name: 'Pocketland', color: '#ef4444', start: { ph: 20, hd: 6 },
    system: 'Out-of-pocket / low-income', real: 'rural India, Nigeria, Cambodia', seats: 5,
    blurb: 'Most care is paid in cash, on the spot. Public clinics are thin and one illness can bankrupt a family.',
    mods: { Access: -1, Quality: 0, Cost: 2, Equity: -2 },
    perk: { name: 'Underdog XP', text: 'Double quest XP. Once per floor, call the NGO: gain 1d4 HD.' },
    curse: { name: 'Catastrophic Spending', text: 'Every failed check costs 1 extra PH.' },
  },
];

const CLASSES = [
  {
    id: 'minister', name: 'Minister', dnd: 'Paladin', icon: '⚜', prof: [],
    job: 'Reads the event aloud, sets the policy, has the final say.',
    ability: { id: 'adv', name: 'Aura of Authority', text: 'Once per floor, your team rolls with advantage.' },
  },
  {
    id: 'treasurer', name: 'Treasurer', dnd: 'Rogue', icon: '🗝', prof: ['Cost'],
    job: 'Controls how many HD the team spends on a roll (max +3). Proficient in Cost.',
    ability: { id: 'audit', name: 'Cunning Audit', text: 'Once per floor, if the check succeeds the HD you spent come back.' },
  },
  {
    id: 'physician', name: 'Chief Physician', dnd: 'Cleric', icon: '✚', prof: ['Quality', 'Access'],
    job: 'Explains the clinical impact. Proficient in Quality and Access.',
    ability: { id: 'heal', name: 'Healing Word', text: 'Once per floor, heal your nation 1d4 PH.' },
  },
  {
    id: 'advocate', name: 'Citizen Advocate', dnd: 'Bard', icon: '♫', prof: ['Equity'],
    job: 'Speaks for the patients. Proficient in Equity.',
    ability: { id: 'speech', name: 'Bardic Speech', text: 'Once per floor, give a speech: +1d4 to your team’s roll.' },
  },
  {
    id: 'liaison', name: 'Donor Liaison', dnd: 'Wildcard', icon: '✦', prof: ['Access'], only: 'pocketland',
    job: 'Plays the NGO and community health worker. Pocketland only. Proficient in Access.',
    ability: { id: 'grant', name: 'Donor Grant', text: 'Once per floor, grant 1 HD of donor money to another nation.' },
  },
];

const enc = (title, stat, dc, text, win, lose, tags = []) => ({ title, stat, dc, text, win, lose, tags });
const boss = (name, dc, stats, dmg, hp, text, tags = []) => ({ name, dc, stats, dmg, hp, text, tags });

const CAMPAIGNS = [
  {
    id: 'health-floor',
    title: 'The Health Floor',
    tagline: 'The original crawl. Four systems, five floors, one very smug Ministry AI.',
    floors: [
      {
        title: 'Outbreak', blurb: 'A new flu strain rips through the capital.',
        encounters: [
          enc('Flu Season From Hell', 'Access', 11, 'Clinics overflow with sick students. Can people get seen?', { ph: 2 }, { ph: -3 }),
          enc('Vaccination Quest', 'Access', 11, 'Anti-vaccine rumors spread online faster than the flu.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Sniffles', 10, ['Access', 'Cost', 'Access'], '1d4', 6, 'A sneezing slime the size of a school bus. Tutorial boss.'),
        quest: 'Who pays when a patient walks into a clinic in your system?',
      },
      {
        title: 'Grey Tsunami', blurb: 'The population ages. Retirees outnumber workers.',
        encounters: [
          enc('The Grey Tsunami', 'Cost', 13, 'Retirees outnumber workers three to one.', { ph: 1, hd: 1 }, { ph: -2, hd: -2 }),
          enc('Doctor Exodus', 'Quality', 12, 'Physicians leave for better pay abroad.', { hd: 1 }, { ph: -3 }),
        ],
        boss: boss('Long-Term Care', 12, ['Cost', 'Quality', 'Equity'], '1d6', 8, 'A thousand-armed nursing-home bill that never stops growing.'),
        quest: 'Name one cost your system controls well and one it does not.',
      },
      {
        title: 'Recession', blurb: 'Tax and payroll revenues collapse. Whose funding bends, and whose breaks?',
        encounters: [
          enc('Recession Rumble', 'Cost', 12, 'Unemployment spikes and revenue drops.', {}, { hd: -3 }, ['recession']),
          enc('Medical Bankruptcy Mimic', 'Equity', 13, 'A family loses its home to a surgery bill.', { ph: 1 }, { ph: -2, hd: -1 }),
        ],
        boss: boss('The Deficit', 13, ['Cost', 'Equity', 'Cost'], '1d6', 9, 'A black hole wearing a pinstriped suit. It eats budgets.', ['recession']),
        quest: 'What happens to a worker who loses their job in your nation?',
      },
      {
        title: 'Pharma Boss', blurb: 'A miracle drug costs $2 million a dose.',
        encounters: [
          enc('Breakthrough Lab', 'Quality', 13, 'A startup announces a new gene therapy.', { ph: 3 }, { hd: -1 }, ['pharma']),
          enc('Hospital Fire Sale', 'Equity', 12, 'Private equity wants to buy your local hospital.', { ph: 1, hd: 1 }, { ph: -2 }),
        ],
        boss: boss('Patent Hydra', 14, ['Cost', 'Equity', 'Quality'], '1d6', 10, 'Cut off one patent and two evergreen extensions grow back.', ['pharma']),
        quest: 'Who decides drug prices in your nation, and how?',
      },
      {
        title: 'Border Plague', blurb: 'A pandemic crosses every border. Trade HD. Cooperate or fall.',
        encounters: [
          enc('Rural Desert', 'Access', 12, 'No doctor within 100 miles of a farming region.', { ph: 2 }, { ph: -3 }),
          enc('Border Closure', 'Equity', 13, 'Neighbors hoard masks and ventilators.', { ph: 2 }, { ph: -2, hd: -1 }),
        ],
        boss: boss('Patient Zero', 14, ['Access', 'Equity', 'Cost', 'Quality'], '1d8', 12, 'The final boss. Nobody beats it alone. HD gifts between nations are encouraged.'),
        quest: 'Which other nation’s system would have helped you most, and why?',
      },
    ],
  },
  {
    id: 'pandemic-spire',
    title: 'The Pandemic Spire',
    tagline: 'Climb a tower of contagion: surveillance, supply chains, surge, vaccines, and the long tail.',
    floors: [
      {
        title: 'Signal Fire', blurb: 'Something new is spreading. Will you notice in time?',
        encounters: [
          enc('Mystery Pneumonia', 'Access', 12, 'Three clinics report the same strange cough. Do you test, or wait?', { ph: 2 }, { ph: -2 }),
          enc('One Lab, One Chance', 'Quality', 12, 'Only one lab can sequence the virus.', { ph: 1, hd: 1 }, { ph: -2 }),
        ],
        boss: boss('The Silent Spreader', 12, ['Access', 'Quality', 'Access'], '1d4', 7, 'Invisible, symptomless, and very social.'),
        quest: 'How does a sick person in your nation get a test, and who pays for it?',
      },
      {
        title: 'Supply Chain Siege', blurb: 'Every nation wants the same masks from the same factory.',
        encounters: [
          enc('PPE Bidding War', 'Cost', 13, 'Prices for masks rise tenfold overnight.', { ph: 1 }, { ph: -1, hd: -2 }),
          enc('Ventilator Shortage', 'Quality', 13, 'You have half the ventilators you need.', { ph: 2 }, { ph: -3 }),
        ],
        boss: boss('The Shipping Kraken', 13, ['Cost', 'Access', 'Equity'], '1d6', 8, 'It wraps its tentacles around every cargo ship.'),
        quest: 'Name one thing your system buys cheaply in bulk and one thing it struggles to buy.',
      },
      {
        title: 'The Surge', blurb: 'Hospitals fill past capacity.',
        encounters: [
          enc('ICU at 120%', 'Quality', 13, 'Beds in the hallways. Staff on triple shifts.', { ph: 2 }, { ph: -3 }),
          enc('Essential Workers', 'Equity', 12, 'Cleaners, drivers, and grocers cannot work from home.', { ph: 2 }, { ph: -2, hd: -1 }),
        ],
        boss: boss('The Surge Golem', 13, ['Quality', 'Equity', 'Access'], '1d6', 9, 'Built from stacked gurneys and unanswered pagers.'),
        quest: 'Who gets paid sick leave in your nation, and who does not?',
      },
      {
        title: 'Vaccine Race', blurb: 'A vaccine works. Now buy it, ship it, and convince people to take it.',
        encounters: [
          enc('Advance Purchase', 'Cost', 13, 'Pay up front for a vaccine that might not work.', { ph: 3 }, { hd: -2 }, ['pharma']),
          enc('Cold Chain', 'Access', 13, 'The vaccine must stay at -70°C all the way to remote villages.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Variant Hydra', 14, ['Access', 'Cost', 'Quality'], '1d6', 10, 'Every mutation grows a new head.', ['pharma']),
        quest: 'Who should get the first vaccine doses, and how does your system decide?',
      },
      {
        title: 'The Long Tail', blurb: 'The emergency ends. The damage does not.',
        encounters: [
          enc('Lockdown Recession', 'Cost', 12, 'Businesses close and tax revenue falls.', {}, { hd: -3 }, ['recession']),
          enc('Long Illness & Burnout', 'Quality', 12, 'Long-term symptoms and exhausted nurses.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Next Pandemic', 14, ['Equity', 'Access', 'Cost', 'Quality'], '1d8', 12, 'The final boss, already waiting in the wings. Share HD or fall together.'),
        quest: 'What one change would best prepare your nation for the next pandemic?',
      },
    ],
  },
  {
    id: 'pharma-labyrinth',
    title: 'The Pharma Labyrinth',
    tagline: 'Generics, insulin, superbugs, gene therapy, and the Elder Patent Hydra.',
    floors: [
      {
        title: 'The Pill Bazaar', blurb: 'Cheap copies, fake copies, and a long line at the pharmacy.',
        encounters: [
          enc('Generic Flood', 'Cost', 11, 'Cheap generic blood-pressure pills hit the market.', { hd: 2 }, { hd: -1 }),
          enc('Counterfeit Pills', 'Quality', 12, 'Fake antimalarials show up in street markets.', { ph: 2 }, { ph: -3 }),
        ],
        boss: boss('The Counterfeiter', 11, ['Quality', 'Access', 'Cost'], '1d4', 6, 'A shapeshifter that looks exactly like real medicine.'),
        quest: 'How does a patient in your nation get a prescription filled, and what do they pay?',
      },
      {
        title: 'The Insulin Trap', blurb: 'A century-old drug at a modern price.',
        encounters: [
          enc('Insulin Price Spike', 'Cost', 13, 'The list price of insulin triples.', { ph: 1, hd: 1 }, { ph: -2, hd: -1 }, ['pharma']),
          enc('Rationing Doses', 'Equity', 13, 'Patients skip doses to make vials last.', { ph: 2 }, { ph: -3 }),
        ],
        boss: boss('The Price Gargoyle', 13, ['Cost', 'Equity', 'Cost'], '1d6', 8, 'Stone-faced. It only speaks in list prices.', ['pharma']),
        quest: 'Who negotiates drug prices in your nation?',
      },
      {
        title: 'Antibiotic Graveyard', blurb: 'The old drugs stop working and nobody builds new ones.',
        encounters: [
          enc('Superbug Outbreak', 'Quality', 13, 'A hospital infection shrugs off every antibiotic you have.', { ph: 2 }, { ph: -3 }),
          enc('Nobody Builds Antibiotics', 'Cost', 13, 'New antibiotics earn little money, so companies quit making them.', { ph: 2 }, { ph: -2 }, ['pharma']),
        ],
        boss: boss('The Resistant Wyrm', 14, ['Quality', 'Access', 'Cost'], '1d6', 9, 'Scales hardened by decades of overprescribing.'),
        quest: 'Why might a market fail to produce a drug that society needs?',
      },
      {
        title: 'The Gene Therapy Vault', blurb: 'A one-time cure that costs $2 million.',
        encounters: [
          enc('The $2 Million Dose', 'Cost', 14, 'A cure exists, priced at a king’s ransom.', { ph: 4 }, { ph: -3 }, ['pharma']),
          enc('Clinical Trial Access', 'Equity', 12, 'Trials only recruit patients in wealthy cities.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Vault Guardian', 14, ['Cost', 'Equity', 'Quality'], '1d6', 10, 'It guards the cure behind a door made of invoices.', ['pharma']),
        quest: 'Should a nation pay any price for a cure? Defend your system’s answer.',
      },
      {
        title: 'Lair of the Elder Hydra', blurb: 'Patents, evergreening, and a choice about who gets medicine.',
        encounters: [
          enc('Evergreening', 'Cost', 13, 'A company tweaks a pill to extend its patent ten more years.', { hd: 2 }, { hd: -2 }, ['pharma']),
          enc('Compulsory License', 'Equity', 13, 'Do you break the patent to make a cheap copy?', { ph: 3 }, { ph: -2, hd: -1 }),
        ],
        boss: boss('The Elder Patent Hydra', 15, ['Cost', 'Quality', 'Equity', 'Access'], '1d8', 12, 'The final boss. Every head holds a different monopoly.', ['pharma']),
        quest: 'How should the world pay for new medicines so poor countries get them too?',
      },
    ],
  },
  {
    id: 'coverage-road',
    title: 'The Road to Universal Coverage',
    tagline: 'From village clinic to global summit: can every nation cover everyone?',
    floors: [
      {
        title: 'The Village Clinic', blurb: 'Primary care starts a day’s walk away.',
        encounters: [
          enc('The Closest Nurse', 'Access', 12, 'The nearest clinic is a full day’s walk.', { ph: 2 }, { ph: -2 }),
          enc('Community Health Workers', 'Cost', 11, 'Train local people to treat fever and diarrhea.', { ph: 2 }, { hd: -1 }),
        ],
        boss: boss('The Long Road', 11, ['Access', 'Cost', 'Access'], '1d4', 6, 'A road that gets longer the poorer you are.'),
        quest: 'What is primary care, and who provides it in your nation?',
      },
      {
        title: 'Mother & Child', blurb: 'Safe births and healthy first years.',
        encounters: [
          enc('Safe Births', 'Quality', 13, 'A complicated delivery needs a skilled midwife now.', { ph: 3 }, { ph: -3 }),
          enc('User Fees at the Door', 'Equity', 13, 'The clinic charges before a mother can be seen.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Fever Witch', 13, ['Access', 'Quality', 'Equity'], '1d6', 8, 'Malaria in a cloak of mosquitoes.'),
        quest: 'How does your nation pay for a baby’s delivery?',
      },
      {
        title: 'Brain Drain', blurb: 'You trained them. Someone else hired them.',
        encounters: [
          enc('Nurses Abroad', 'Quality', 12, 'Half your graduating nurses take jobs overseas.', { hd: 1 }, { ph: -3 }),
          enc('Rural Posting', 'Access', 13, 'No doctor wants to work in the mountains.', { ph: 2 }, { ph: -2 }),
        ],
        boss: boss('The Recruiter', 13, ['Cost', 'Quality', 'Access'], '1d6', 9, 'Smiles, shakes hands, and steals your staff.'),
        quest: 'Why do health workers leave, and how can your system make them stay?',
      },
      {
        title: 'Climate Storm', blurb: 'Heat, floods, and a hospital underwater.',
        encounters: [
          enc('Heat Wave', 'Access', 12, 'Elderly people overheat in apartments with no cooling.', { ph: 2 }, { ph: -3 }),
          enc('Flooded Hospital', 'Cost', 13, 'The regional hospital is under a meter of water.', { ph: 1, hd: 1 }, { ph: -1, hd: -2 }),
        ],
        boss: boss('The Storm Titan', 14, ['Access', 'Equity', 'Cost'], '1d6', 10, 'Lightning in one hand, a flood in the other.'),
        quest: 'Which people in your nation are most exposed to climate health risks?',
      },
      {
        title: 'The Coverage Summit', blurb: 'Every nation at one table. Can you leave no one behind?',
        encounters: [
          enc('Financing Deal', 'Cost', 13, 'Raise taxes, add insurance, or keep cash fees?', { hd: 2 }, { hd: -2 }),
          enc('Leave No One Behind', 'Equity', 14, 'Migrants, prisoners, and the very poor are still uncovered.', { ph: 3 }, { ph: -3 }),
        ],
        boss: boss('The Coverage Gap', 14, ['Equity', 'Cost', 'Access', 'Quality'], '1d8', 12, 'The final boss: a chasm between who needs care and who gets it.'),
        quest: 'What is the next step your nation should take toward universal coverage?',
      },
    ],
  },
];

const DEBRIEF = [
  'Which nation’s citizens were healthiest, and what did it cost them?',
  'Did luck or system design decide the outcome? Point to a floor.',
  'Why can a poor country not simply copy the UK or Germany?',
  'Which trade-off would you accept: waits, taxes, or bills?',
];

const RULES = {
  bossVictoryPh: 2,
  bossEscapePh: -2,
  critPh: 2,
  fumble: { ph: -2, hd: -1 },
  breakthroughPh: 3,
  proficiency: 2,
  maxHdSpend: 3,
  equityBonus: 3,
};

function meta() {
  return {
    stats: STATS,
    nations: NATIONS,
    classes: CLASSES,
    debrief: DEBRIEF,
    rules: RULES,
    campaigns: CAMPAIGNS.map(c => ({
      id: c.id, title: c.title, tagline: c.tagline,
      floors: c.floors.map(f => ({ title: f.title, blurb: f.blurb, boss: f.boss.name })),
    })),
  };
}

module.exports = { STATS, NATIONS, CLASSES, CAMPAIGNS, DEBRIEF, RULES, meta };
