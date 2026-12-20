import type { TriviaQuestion } from '../types';

type CompactQ = [
  id: string,
  category:
    | 'MOVIES & TV'
    | 'GAMES & ARCADE'
    | 'TECH & WEB'
    | 'POP CULTURE'
    | 'TOYS & FADS'
    | 'SCIENCE & WORLD',
  prompt: string,
  options: [string, string, string, string],
  fact: string,
];

function buildPack(items: CompactQ[]): TriviaQuestion[] {
  return items.map(([id, category, prompt, options, fact]) => ({
    id,
    category,
    prompt,
    options,
    correctIndex: 0,
    fact,
    timeLimitSec: 15,
  }));
}

export const TV_GAMES_TECH_POP_PACK: TriviaQuestion[] = buildPack([
  // =========================================================================
  // MOVIES & TV — 90s Television (20 new questions)
  // =========================================================================
  [
    'tv_friends_cafe',
    'MOVIES & TV',
    'In the hit 1990s sitcom "Friends", what is the name of the Manhattan coffeehouse where the six pals hang out?',
    ['Central Perk', 'Monk\'s Cafe', 'The Peach Pit', 'The Max'],
    'Central Perk\'s orange velvet sofa became one of the most recognizable sets in TV history.',
  ],
  [
    'tv_seinfeld_nothing',
    'MOVIES & TV',
    'Which NBC sitcom starring Jerry, George, Elaine, and Kramer famously pitched itself as a "show about nothing"?',
    ['Seinfeld', 'Frasier', 'Mad About You', 'NewsRadio'],
    'Over 76 million US viewers tuned in to watch the Seinfeld series finale in May 1998.',
  ],
  [
    'tv_x_files',
    'MOVIES & TV',
    'FBI agents Fox Mulder and Dana Scully investigated paranormal mysteries on which iconic 1990s sci-fi series?',
    ['The X-Files', 'Twin Peaks', 'Sliders', 'Millennium'],
    '"The Truth Is Out There" was the signature tagline of Chris Carter\'s hit Fox drama.',
  ],
  [
    'tv_simpsons_town',
    'MOVIES & TV',
    'In the 1990s animated juggernaut "The Simpsons", what is the name of the town where Homer and his family live?',
    ['Springfield', 'Shelbyville', 'Quahog', 'South Park'],
    'The Simpsons became the defining animated comedy of the 1990s, winning dozens of Emmy Awards.',
  ],
  [
    'tv_saved_by_bell',
    'MOVIES & TV',
    'Zack Morris, Kelly Kapowski, and A.C. Slater attended which California high school on "Saved by the Bell"?',
    ['Bayside High', 'West Beverly High', 'Sunnydale High', 'John Adams High'],
    'Zack Morris\'s giant brick cell phone and "Time Out!" freezes were pure early-90s TV magic.',
  ],
  [
    'tv_buffy_town',
    'MOVIES & TV',
    'On 1997\'s "Buffy the Vampire Slayer", Sarah Michelle Gellar fought the forces of darkness in which California town?',
    ['Sunnydale', 'Capeside', 'Twin Peaks', 'Mystic Falls'],
    'Sunnydale High sat right on top of a supernatural portal known as the Hellmouth.',
  ],
  [
    'tv_rugrats',
    'MOVIES & TV',
    'Which beloved 1990s Nickelodeon cartoon followed talking babies Tommy Pickles, Chuckie Finster, and Angelica?',
    ['Rugrats', 'Hey Arnold!', 'Doug', 'Rocko\'s Modern Life'],
    'Rugrats debuted in 1991 and even spawned a $100M+ theatrical movie in 1998.',
  ],
  [
    'tv_power_rangers',
    'MOVIES & TV',
    'Debuting in 1993, "Mighty Morphin Power Rangers" featured five teens piloting giant robotic vehicles called what?',
    ['Zords', 'Mechs', 'Gundams', 'Titans'],
    'When combined together, the Dinozords formed the towering Megazord.',
  ],
  [
    'tv_family_matters',
    'MOVIES & TV',
    'Which suspender-wearing neighbor on 90s TGIF sitcom "Family Matters" became famous for asking "Did I do that?"?',
    ['Steve Urkel', 'Carlton Banks', 'Joey Gladstone', 'Cory Matthews'],
    'Originally written as a one-episode guest, Jaleel White\'s Steve Urkel became the breakout star of the show.',
  ],
  [
    'tv_full_house',
    'MOVIES & TV',
    'On the San Francisco sitcom "Full House", which character was famous for the catchphrase "Have mercy!"?',
    ['Uncle Jesse', 'Danny Tanner', 'Joey Gladstone', 'Kimmy Gibbler'],
    'John Stamos played Elvis-loving musician Jesse Katsopolis across all eight seasons.',
  ],
  [
    'tv_boy_meets_world',
    'MOVIES & TV',
    'On "Boy Meets World" (1993-2000), who was the wise next-door neighbor and teacher who followed Cory and Shawn all the way to college?',
    ['Mr. Feeny', 'Mr. Belding', 'Mr. Turner', 'Principal Skinner'],
    'William Daniels\'s Mr. Feeny delivered timeless life lessons every Friday night on ABC\'s TGIF.',
  ],
  [
    'tv_er_chicago',
    'MOVIES & TV',
    'Which groundbreaking 1994 NBC medical drama set in Chicago launched George Clooney to stardom as Dr. Doug Ross?',
    ['ER', 'Chicago Hope', 'St. Elsewhere', 'House'],
    'Created by Jurassic Park author Michael Crichton, ER won 23 Primetime Emmy Awards.',
  ],
  [
    'tv_frasier_city',
    'MOVIES & TV',
    'In the 1993 "Cheers" spin-off "Frasier", Dr. Frasier Crane hosts a call-in psychiatry radio show in which city?',
    ['Seattle', 'Boston', 'San Francisco', 'Portland'],
    'Frasier won five consecutive Emmy Awards for Outstanding Comedy Series from 1994 to 1998.',
  ],
  [
    'tv_beverly_hills_90210',
    'MOVIES & TV',
    'What was the name of the retro diner where Brandon, Brenda, Dylan, and Kelly hung out on "Beverly Hills, 90210"?',
    ['The Peach Pit', 'Central Perk', 'Arnold\'s', 'Luke\'s Diner'],
    'Beverly Hills, 90210 ran for 10 seasons from 1990 to 2000 and invented the modern teen prime-time soap.',
  ],
  [
    'tv_animaniacs',
    'MOVIES & TV',
    'Which zany 1993 Steven Spielberg-produced animated series starred Yakko, Wakko, and Dot living in the Warner Bros. water tower?',
    ['Animaniacs', 'Tiny Toon Adventures', 'Freakazoid!', 'Pinky and the Brain'],
    'Animaniacs also spun off fan-favorite lab mice Pinky and the Brain into their own show.',
  ],
  [
    'tv_twin_peaks',
    'MOVIES & TV',
    'David Lynch\'s surreal 1990 mystery series "Twin Peaks" centered on FBI Agent Dale Cooper investigating whose murder?',
    ['Laura Palmer', 'Audrey Horne', 'Donna Hayward', 'Shelly Johnson'],
    'Twin Peaks\'s cherry pie, "damn fine coffee," and eerie mystery transformed prestige television.',
  ],
  [
    'tv_batman_tas',
    'MOVIES & TV',
    'Debuting in 1992 with a dark art-deco look, which animated series introduced fan-favorite character Harley Quinn?',
    ['Batman: The Animated Series', 'X-Men: The Animated Series', 'Spider-Man', 'Gargoyles'],
    'Kevin Conroy and Mark Hamill voiced Batman and the Joker in the Emmy-winning classic.',
  ],
  [
    'tv_bill_nye',
    'MOVIES & TV',
    'Wearing a lab coat and bow tie, who hosted the beloved 1993-1998 educational show that classrooms cheered whenever the TV cart rolled in?',
    ['Bill Nye the Science Guy', 'Beakman', 'Mr. Wizard', 'Carl Sagan'],
    'Bill Nye the Science Guy won 19 Emmy Awards during its five-season run.',
  ],
  [
    'tv_dawsons_creek',
    'MOVIES & TV',
    'Premiering in 1998 with Paula Cole\'s "I Don\'t Want to Wait", which WB teen drama was set in the fictional town of Capeside?',
    ['Dawson\'s Creek', 'Felicity', 'Party of Five', 'My So-Called Life'],
    'Dawson\'s Creek starred James Van Der Beek, Katie Holmes, Joshua Jackson, and Michelle Williams.',
  ],
  [
    'tv_sopranos_1999',
    'MOVIES & TV',
    'Premiering on HBO in January 1999, which crime drama starred James Gandolfini as New Jersey mob boss Tony Soprano?',
    ['The Sopranos', 'Oz', 'The Wire', 'NYPD Blue'],
    'The Sopranos kicked off television\'s modern golden age right at the close of the 1990s.',
  ],

  // =========================================================================
  // GAMES & ARCADE (16 new questions)
  // =========================================================================
  [
    'game_snes_1991',
    'GAMES & ARCADE',
    'Which 16-bit Nintendo home console launched in North America in August 1991 bundled with "Super Mario World"?',
    ['Super Nintendo (SNES)', 'Nintendo 64', 'Game Boy Color', 'Virtual Boy'],
    'The SNES featured Mode 7 scaling and legendary titles like A Link to the Past and Chrono Trigger.',
  ],
  [
    'game_sonic_1991',
    'GAMES & ARCADE',
    'Debuting in June 1991 on the Sega Genesis, which supersonic blue mascot raced through Green Hill Zone?',
    ['Sonic the Hedgehog', 'Crash Bandicoot', 'Spyro the Dragon', 'Mega Man'],
    'Sonic\'s "blast processing" speed made Sega a fierce rival to Nintendo throughout the early 90s.',
  ],
  [
    'game_street_fighter_2',
    'GAMES & ARCADE',
    'Released in arcades in 1991, which Capcom classic ignited the 1990s fighting-game boom with Ryu, Ken, and Chun-Li?',
    ['Street Fighter II', 'Tekken', 'Virtua Fighter', 'Fatal Fury'],
    'Street Fighter II introduced combo chains and six-button arcade cabinets everywhere.',
  ],
  [
    'game_mortal_kombat',
    'GAMES & ARCADE',
    'Debuting in 1992 with digitized actors and "Finish Him!" moves, which fighting game helped spark the creation of the ESRB rating system?',
    ['Mortal Kombat', 'Killer Instinct', 'Primal Rage', 'Darkstalkers'],
    'Sub-Zero and Scorpion became instant 1990s gaming icons alongside the ESRB\'s launch in 1994.',
  ],
  [
    'game_doom_1993',
    'GAMES & ARCADE',
    'Released as shareware in December 1993 by id Software, which Mars-set first-person shooter revolutionized PC gaming?',
    ['DOOM', 'Quake', 'Half-Life', 'Duke Nukem 3D'],
    'DOOM popularized "deathmatch" multiplayer and custom fan-made WAD levels.',
  ],
  [
    'game_ps1_launch',
    'GAMES & ARCADE',
    'In September 1995, Sony entered the North American console market with which gray CD-ROM system?',
    ['PlayStation', 'Dreamcast', 'Saturn', '3DO'],
    'The original PlayStation became the first home console to ship over 100 million units.',
  ],
  [
    'game_mario_64',
    'GAMES & ARCADE',
    'Launching alongside the Nintendo 64 in 1996, which groundbreaking 3D platformer let players leap into paintings inside Peach\'s Castle?',
    ['Super Mario 64', 'Banjo-Kazooie', 'Super Mario Sunshine', 'Donkey Kong 64'],
    'Super Mario 64 established the template for 3D analog-stick movement and camera controls.',
  ],
  [
    'game_goldeneye_007',
    'GAMES & ARCADE',
    'Which 1997 Nintendo 64 spy shooter became the undisputed king of 4-player split-screen dorm-room multiplayer?',
    ['GoldenEye 007', 'Perfect Dark', 'Turok', 'Star Fox 64'],
    'Picking Oddjob or enabling Big Head Mode in GoldenEye 007 was peak late-90s multiplayer.',
  ],
  [
    'game_ff7',
    'GAMES & ARCADE',
    'Spanning three PlayStation CDs in 1997, which RPG starred Cloud Strife, Aerith, and villain Sephiroth?',
    ['Final Fantasy VII', 'Chrono Trigger', 'Final Fantasy VIII', 'Xenogears'],
    'Final Fantasy VII brought cinematic JRPG storytelling to millions of Western console players.',
  ],
  [
    'game_ocarina_time',
    'GAMES & ARCADE',
    'Released in November 1998 for the Nintendo 64, which Legend of Zelda adventure introduced Z-targeting and Hyrule Field in 3D?',
    ['Ocarina of Time', 'Majora\'s Mask', 'A Link to the Past', 'Link\'s Awakening'],
    'Ocarina of Time remains one of the highest-rated video games in history.',
  ],
  [
    'game_pokemon_1998',
    'GAMES & ARCADE',
    'Arriving in North America on Game Boy in September 1998, which two monster-catching versions kicked off a global craze?',
    ['Pokemon Red and Blue', 'Pokemon Gold and Silver', 'Pokemon Ruby and Sapphire', 'Pokemon Black and White'],
    'Players connected Game Boys with a physical Link Cable to trade all 151 original Pokemon.',
  ],
  [
    'game_starcraft',
    'GAMES & ARCADE',
    'Released by Blizzard in 1998, which sci-fi real-time strategy hit pitted Terrans, Zerg, and Protoss against each other?',
    ['StarCraft', 'Command & Conquer', 'Age of Empires', 'Warcraft II'],
    'StarCraft launched modern professional esports, especially in South Korea\'s PC bangs.',
  ],
  [
    'game_half_life',
    'GAMES & ARCADE',
    'Valve\'s 1998 debut PC shooter starred crowbar-wielding physicist Gordon Freeman surviving a resonance cascade at Black Mesa?',
    ['Half-Life', 'Unreal', 'System Shock 2', 'Quake II'],
    'Half-Life told its entire story seamlessly from first-person perspective with zero cutscenes.',
  ],
  [
    'game_metal_gear_solid',
    'GAMES & ARCADE',
    'Directed by Hideo Kojima in 1998, which PlayStation stealth classic starred Solid Snake infiltrating Shadow Moses Island?',
    ['Metal Gear Solid', 'Syphon Filter', 'Tenchu', 'Resident Evil 2'],
    'Boss Psycho Mantis famously "read" your PlayStation Memory Card unless you plugged your controller into Port 2!',
  ],
  [
    'game_tomb_raider',
    'GAMES & ARCADE',
    'Debuting in 1996, which 3D action-adventure series introduced archaeologist adventurer Lara Croft?',
    ['Tomb Raider', 'Resident Evil', 'Silent Hill', 'Dino Crisis'],
    'Lara Croft became one of the most recognizable video game icons of the late 1990s.',
  ],
  [
    'game_dreamcast_9999',
    'GAMES & ARCADE',
    'On the memorable date 9/9/99, Sega launched which pioneering 128-bit console with a built-in dial-up modem?',
    ['Sega Dreamcast', 'Sega Saturn', 'Sega Nomad', 'Sega CD'],
    'Dreamcast launched with arcade-perfect Soulcalibur, Sonic Adventure, and NFL 2K.',
  ],

  // =========================================================================
  // TECH & WEB (14 new questions)
  // =========================================================================
  [
    'tech_windows_95',
    'TECH & WEB',
    'Launching in August 1995 to the Rolling Stones\' "Start Me Up", which operating system introduced the Start button and Taskbar?',
    ['Windows 95', 'Windows 3.1', 'OS/2 Warp', 'Mac OS 8'],
    'Midnight software store lines formed around the world just to buy boxed copies of Windows 95.',
  ],
  [
    'tech_aol_mail',
    'TECH & WEB',
    'What cheerful three-word voice greeting welcomed millions of 1990s America Online users whenever an email arrived?',
    ['"You\'ve got mail!"', '"Inbox ready now!"', '"New letter here!"', '"Message unlocked!"'],
    'Voice actor Elwood Edwards recorded the phrase in 1989 on a cassette deck in his living room.',
  ],
  [
    'tech_netscape',
    'TECH & WEB',
    'Released in late 1994, which dominant early web browser featured a ship\'s wheel icon and sparked the first "browser wars"?',
    ['Netscape Navigator', 'Mozilla Firefox', 'Safari', 'Opera Mini'],
    'Netscape also created JavaScript in 1995—originally in just 10 days!',
  ],
  [
    'tech_google_1998',
    'TECH & WEB',
    'Founded in a Menlo Park garage in September 1998 by Larry Page and Sergey Brin, which search engine took its name from a huge number?',
    ['Google', 'Yahoo!', 'AltaVista', 'Ask Jeeves'],
    'The name was a playful misspelling of "googol" (1 followed by 100 zeros).',
  ],
  [
    'tech_imac_g3',
    'TECH & WEB',
    'Unveiled by Apple in 1998, which all-in-one translucent Bondi Blue desktop computer ditched the floppy drive for USB?',
    ['iMac G3', 'PowerBook G4', 'Apple IIgs', 'Mac Classic'],
    'The colorful candy-shell iMac G3 later arrived in Strawberry, Blueberry, Lime, Grape, and Tangerine.',
  ],
  [
    'tech_aim_1997',
    'TECH & WEB',
    'Launched in 1997, what teen chat staple featured custom buddy-list "Away Messages" and creaking door sounds when friends signed on?',
    ['AOL Instant Messenger (AIM)', 'ICQ Mail', 'MSN Spaces', 'Skype'],
    'Crafting a cryptic song-lyric AIM Away Message was peak late-90s digital culture.',
  ],
  [
    'tech_napster_1999',
    'TECH & WEB',
    'Created by college student Shawn Fanning in 1999, which peer-to-peer MP3 sharing service shook the music industry?',
    ['Napster', 'LimeWire', 'Kazaa', 'iTunes'],
    'At its peak, Napster had tens of millions of users trading MP3s over dorm Ethernet and dial-up.',
  ],
  [
    'tech_palm_pilot',
    'TECH & WEB',
    'What 1990s pocket touchscreen organizer used a plastic stylus and "Graffiti" handwriting strokes to track contacts and calendars?',
    ['PalmPilot', 'BlackBerry Curve', 'iPod Touch', 'Sidekick'],
    'Before smartphones, a PalmPilot clipped to your belt was the ultimate 90s business gadget.',
  ],
  [
    'tech_geocities',
    'TECH & WEB',
    'Which late-90s web-hosting service let fans build free homepages packed with spinning GIFs, visitor counters, and "Under Construction" signs?',
    ['GeoCities', 'MySpace', 'Tumblr', 'WordPress'],
    'GeoCities organized personal sites into themed "neighborhoods" like Area51, SiliconValley, and Hollywood.',
  ],
  [
    'tech_ebay_1995',
    'TECH & WEB',
    'Founded in 1995 as AuctionWeb, which online marketplace famously sold a broken laser pointer as its very first item?',
    ['eBay', 'Amazon', 'Craigslist', 'Etsy'],
    'Pierre Omidyar\'s site was renamed eBay in 1997 and fueled the late-90s Beanie Baby auction boom.',
  ],
  [
    'tech_amazon_books',
    'TECH & WEB',
    'When Amazon.com launched online in July 1995, what was the only product category it originally sold?',
    ['Books', 'Music CDs', 'VHS tapes', 'Computer parts'],
    'Amazon billed itself as "Earth\'s Biggest Bookstore" before expanding to music and videos in 1998.',
  ],
  [
    'tech_nokia_5110',
    'TECH & WEB',
    'Which indestructible late-90s Finnish cell phone came with swappable colored faceplates and the addictive monochrome game "Snake"?',
    ['Nokia 5110', 'Motorola RAZR', 'Sony Walkman Phone', 'BlackBerry Pearl'],
    'Nokia\'s classic Snake game on monochrome LCD screens ate up millions of hours in the late 90s.',
  ],
  [
    'tech_zip_drive',
    'TECH & WEB',
    'Introduced by Iomega in 1994, what thick blue 100 MB removable disk bridged the gap between floppy disks and CD burners?',
    ['The Zip Disk', 'The Jazz Card', 'The MiniDisc', 'The SD Card'],
    'A single 100 MB Zip Disk held as much data as roughly 70 standard 3.5-inch floppy disks!',
  ],
  [
    'tech_linux_1991',
    'TECH & WEB',
    'In 1991, Finnish student Linus Torvalds released the first version of which free, open-source operating system kernel?',
    ['Linux', 'FreeBSD', 'Solaris', 'BeOS'],
    'Today, Linux powers most web servers, supercomputers, and Android devices around the world.',
  ],

  // =========================================================================
  // POP CULTURE & TOYS & FADS (10 new questions)
  // =========================================================================
  [
    'pop_furby_1998',
    'TOYS & FADS',
    'Which owl-like robotic plush toy spoke "Furbish" and triggered frenzied holiday shopping lines in late 1998?',
    ['Furby', 'Tickle Me Elmo', 'Tamagotchi', 'Giga Pet'],
    'Over 40 million Furbies were sold in their first three years, and some offices even banned them as "listening devices"!',
  ],
  [
    'pop_tickle_elmo',
    'TOYS & FADS',
    'Which giggling red plush toy sparked the biggest toy-store craze of Christmas 1996?',
    ['Tickle Me Elmo', 'Teddy Ruxpin', 'Cabbage Patch Kid', 'Beanie Baby'],
    'Pressing Elmo\'s tummy three times sent him into a shaking fit of laughter.',
  ],
  [
    'pop_super_soaker',
    'TOYS & FADS',
    'What iconic 1990s foam-dart blaster brand became synonymous with indoor living-room battles and bright neon darts?',
    ['Nerf', 'Bop It', 'Koosh', 'Crossfire'],
    'The Nerf Bow \'n\' Arrow (1991) and Sharpshooter (1992) kicked off the foam-dart blaster era.',
  ],
  [
    'pop_lisa_frank',
    'TOYS & FADS',
    'Which artist\'s brand covered 1990s school folders, Trapper Keepers, and stickers with neon rainbow dolphins, unicorns, and leopards?',
    ['Lisa Frank', 'Sanrio', 'Keith Haring', 'Paul Frank'],
    'Lisa Frank binders were the ultimate elementary-school status symbol all decade long.',
  ],
  [
    'pop_dunkaroos',
    'POP CULTURE',
    'Which beloved 1990s lunchbox snack paired tiny kangaroo-shaped graham cookies with a tub of vanilla frosting and rainbow sprinkles?',
    ['Dunkaroos', 'Gushers', 'Fruit by the Foot', 'Lunchables'],
    'Introduced in 1990, Dunkaroos were so fondly remembered that they were relaunched 30 years later.',
  ],
  [
    'pop_butterfly_clips',
    'POP CULTURE',
    'What tiny colorful plastic hair accessories were clipped in rows across millions of late-90s hairstyles?',
    ['Butterfly clips', 'Banana combs', 'Crimping pins', 'Velvet ribbons'],
    'Paired with platform sneakers and tattoo chokers, mini butterfly clips ruled 1998-1999 style.',
  ],
  [
    'pop_jnco_jeans',
    'POP CULTURE',
    'Which late-90s streetwear brand was famous for ultra-wide-leg denim jeans with cuffs wide enough to swallow your sneakers?',
    ['JNCO', 'FUBU', 'Starter', 'Cross Colours'],
    'Some JNCO styles had leg openings measuring over 40 inches around!',
  ],
  [
    'pop_starter_jacket',
    'POP CULTURE',
    'Which puffy half-zip pullover sports jacket with a giant front pouch pocket was a must-have 1990s winter fashion icon?',
    ['A Starter jacket', 'A Members Only jacket', 'A bomber trench', 'A fleece vest'],
    'Charlotte Hornets teal-and-purple Starter jackets were everywhere in the early 90s—even far from North Carolina.',
  ],
  [
    'pop_magic_eye',
    'TOYS & FADS',
    'Which 1990s book series challenged people to cross their eyes at swirling patterns until a hidden 3D image popped out?',
    ['Magic Eye', 'Where\'s Waldo?', 'Goosebumps', 'I Spy'],
    'Magic Eye autostereogram posters hung in malls and doctor waiting rooms throughout 1993-1995.',
  ],
  [
    'pop_goosebumps',
    'POP CULTURE',
    'Written by R.L. Stine starting in 1992, which spooky children\'s book series had bumpy neon covers and twists on every page?',
    ['Goosebumps', 'Animorphs', 'Fear Street', 'Scary Stories'],
    'Titles like Say Cheese and Die! and Night of the Living Dummy sold hundreds of millions of copies.',
  ],

  // =========================================================================
  // SCIENCE & WORLD (6 new questions)
  // =========================================================================
  [
    'sci_euro_1999',
    'SCIENCE & WORLD',
    'Introduced as an electronic accounting currency in January 1999, what unified European currency replaced francs, marks, and lire?',
    ['The Euro', 'The Sterling', 'The Krone', 'The ECU Note'],
    'Euro banknotes and coins entered everyday circulation three years later on January 1, 2002.',
  ],
  [
    'sci_iss_1998',
    'SCIENCE & WORLD',
    'In November 1998, the launch of the Russian Zarya module began orbital assembly of what historic space outpost?',
    ['The International Space Station', 'Mir', 'Skylab', 'Lunar Gateway'],
    'The ISS has been continuously inhabited by astronauts since November 2000.',
  ],
  [
    'sci_deep_blue',
    'SCIENCE & WORLD',
    'In May 1997, IBM\'s chess supercomputer Deep Blue defeated which reigning World Chess Champion in a six-game match?',
    ['Garry Kasparov', 'Bobby Fischer', 'Anatoly Karpov', 'Magnus Carlsen'],
    'Deep Blue could evaluate 200 million chess positions per second.',
  ],
  [
    'sci_comet_sl9',
    'SCIENCE & WORLD',
    'In July 1994, astronomers watched in awe as fragments of Comet Shoemaker-Levy 9 slammed into which giant planet?',
    ['Jupiter', 'Saturn', 'Mars', 'Neptune'],
    'It was the first direct observation of an extraterrestrial collision in our solar system.',
  ],
  [
    'sci_exoplanet_1995',
    'SCIENCE & WORLD',
    'In 1995, astronomers Michel Mayor and Didier Queloz discovered 51 Pegasi b—the first confirmed planet orbiting what?',
    ['A Sun-like star outside our solar system', 'A black hole', 'Halley\'s Comet', 'The Moon'],
    'Their groundbreaking exoplanet discovery later earned the 2019 Nobel Prize in Physics.',
  ],
  [
    'sci_harry_potter_1997',
    'SCIENCE & WORLD',
    'Published in the UK in June 1997, what debut fantasy novel by J.K. Rowling kicked off a global reading phenomenon?',
    ['Harry Potter and the Philosopher\'s Stone', 'The Golden Compass', 'Eragon', 'The Lightning Thief'],
    'Released in the US in 1998 as "Sorcerer\'s Stone", it launched one of the best-selling book series ever.',
  ],
]);
