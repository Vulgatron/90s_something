import { MOVIES_AND_ACTORS_PACK } from './questionPacks/moviesAndActors';
import { MUSIC_AND_SPORTS_PACK } from './questionPacks/musicAndSports';
import { TV_GAMES_TECH_POP_PACK } from './questionPacks/tvGamesTechPop';
import type { LightningQuestion, TriviaQuestion } from './types';

export const STANDARD_QUESTIONS: TriviaQuestion[] = [
  // TECH & WEB
  {
    id: 'tech_www',
    category: 'TECH & WEB',
    prompt: 'In 1991, which groundbreaking global information system opened publicly to internet users?',
    options: [
      'The World Wide Web',
      'Bluetooth Wireless',
      'Fiber-Optic Satellite TV',
      'Cloud Streaming Video',
    ],
    correctIndex: 0,
    fact: 'Tim Berners-Lee published the first public website in August 1991.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_sms',
    category: 'TECH & WEB',
    prompt: 'What festive two-word phrase was sent in the very first SMS text message in December 1992?',
    options: ['Happy New Year', 'Hello World', 'Merry Christmas', 'Testing 123'],
    correctIndex: 2,
    fact: 'Engineer Neil Papworth sent "Merry Christmas" over a UK cellular network in 1992.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_dvd',
    category: 'TECH & WEB',
    prompt: 'Which shiny optical disc format debuted in 1996-1997 and gradually replaced VHS tapes?',
    options: ['Blu-ray Disc', 'DVD', 'MiniDisc', 'LaserTape'],
    correctIndex: 1,
    fact: 'DVDs launched in Japan in late 1996 and hit North American shelves in 1997.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_usb',
    category: 'TECH & WEB',
    prompt: 'Introduced in 1996, what does the computer port acronym "USB" stand for?',
    options: [
      'Unified Signal Bridge',
      'Universal Serial Bus',
      'Ultra Speed Bandwidth',
      'User System Bay',
    ],
    correctIndex: 1,
    fact: 'USB 1.0 arrived in January 1996 to replace a tangle of serial and parallel cables.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_mp3',
    category: 'TECH & WEB',
    prompt: 'Which compressed digital audio file format exploded in popularity across late-90s home PCs?',
    options: ['FLAC', 'MP3', 'OGG', 'MIDI-X'],
    correctIndex: 1,
    fact: 'MP3 shrank CD-quality tracks to roughly one-tenth their original file size.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_y2k',
    category: 'TECH & WEB',
    prompt: 'Why did the "Y2K Bug" worry computer programmers as the 1990s came to a close?',
    options: [
      'Modems could not dial 4-digit years',
      'Two-digit years might roll "99" to "00"',
      'CRT monitors would lose color sync',
      'Floppy disks expired after 1999',
    ],
    correctIndex: 1,
    fact: 'Legacy software stored years as two digits, risking 2000 being misread as 1900.',
    timeLimitSec: 15,
  },

  // POP CULTURE
  {
    id: 'pop_vhs_rewind',
    category: 'POP CULTURE',
    prompt: 'What classic 3-word reminder sticker was plastered on nearly every 1990s rental VHS tape?',
    options: [
      'Keep It Reel',
      'Be Kind, Rewind',
      'Fast Forward Only',
      'Return By Midnight',
    ],
    correctIndex: 1,
    fact: 'Many video stores even charged a small fee if you returned a tape un-rewound!',
    timeLimitSec: 15,
  },
  {
    id: 'pop_pogs',
    category: 'POP CULTURE',
    prompt: 'In the mid-90s schoolyard milk-cap game, what was the heavy disc used to flip a stack called?',
    options: ['A Slammer', 'A Striker', 'A Spinner', 'A Bouncer'],
    correctIndex: 0,
    fact: 'Players tossed thick plastic or metal slammers onto stacks of cardboard caps.',
    timeLimitSec: 15,
  },
  {
    id: 'pop_keychain_pet',
    category: 'POP CULTURE',
    prompt: 'What pocket-sized 1996 electronic fad had kids frantically feeding and cleaning a pixelated pet?',
    options: [
      'Digital keychain virtual pets',
      'Voice-activated robot watches',
      'Infrared trading pagers',
      'Solar pocket synthesizers',
    ],
    correctIndex: 0,
    fact: 'Millions of LCD keychain virtual pets chirped inside backpacks during the late 90s.',
    timeLimitSec: 15,
  },
  {
    id: 'pop_slang_all_that',
    category: 'POP CULTURE',
    prompt: 'In classic 1990s slang, completing the phrase "All that and a..." meant something was awesome. What finished it?',
    options: ['Bucket of fries', 'Bag of chips', 'Can of soda', 'Stack of tapes'],
    correctIndex: 1,
    fact: '"All that and a bag of chips" was peak mid-90s praise for anything extra cool.',
    timeLimitSec: 15,
  },
  {
    id: 'pop_mood_rings',
    category: 'POP CULTURE',
    prompt: 'Which iconic 90s fashion trend paired oversized plaid flannel shirts with combat boots and ripped denim?',
    options: ['Disco Glam', 'Grunge', 'Vaporwave', 'Synth-Goth'],
    correctIndex: 1,
    fact: 'Born in the Pacific Northwest music scene, grunge dominated early-90s fashion.',
    timeLimitSec: 15,
  },
  {
    id: 'pop_disposable_cam',
    category: 'POP CULTURE',
    prompt: 'Before camera phones, what single-use 90s party staple had to be wound with a thumbwheel after every shot?',
    options: [
      'A disposable film camera',
      'A thermal sticker printer',
      'A magnetic photo floppy',
      'A pocket camcorder',
    ],
    correctIndex: 0,
    fact: 'You had to drop the whole plastic camera at a 1-hour photo counter to see your pics!',
    timeLimitSec: 15,
  },

  // MUSIC & VIBES
  {
    id: 'music_cd_boom',
    category: 'MUSIC & VIBES',
    prompt: 'During the 1990s, what portable music player featured "Anti-Skip Protection" for bumpy bus rides?',
    options: [
      'Portable CD player',
      'Reel-to-reel deck',
      'Pocket vinyl spinner',
      'Cassette boombox',
    ],
    correctIndex: 0,
    fact: 'Electronic shock buffers pre-read audio into memory so footsteps would not skip tracks.',
    timeLimitSec: 15,
  },
  {
    id: 'music_macarena',
    category: 'MUSIC & VIBES',
    prompt: 'Which infectious 1996 dance craze had everyone extending arms out, flipping palms, and hopping 90 degrees?',
    options: ['The Hustle', 'The Macarena', 'The Charleston', 'The Electric Slide'],
    correctIndex: 1,
    fact: 'The Macarena spent 14 straight weeks at #1 on the US singles chart in 1996.',
    timeLimitSec: 15,
  },
  {
    id: 'music_grunge_city',
    category: 'MUSIC & VIBES',
    prompt: 'Which US city became the world capital of early-1990s alternative grunge rock?',
    options: ['Austin', 'Seattle', 'Miami', 'Chicago'],
    correctIndex: 1,
    fact: 'Seattle clubs and indie labels launched the global grunge wave in 1991.',
    timeLimitSec: 15,
  },
  {
    id: 'music_mixtape',
    category: 'MUSIC & VIBES',
    prompt: 'How did 90s teens commonly record their favorite radio hits onto a blank cassette mixtape?',
    options: [
      'Pressing Record + Play when the DJ stopped talking',
      'Downloading tracks via 3G mobile data',
      'Dragging files onto a USB flash drive',
      'Beaming songs through infrared TV remotes',
    ],
    correctIndex: 0,
    fact: 'Timing the pause button right before a radio DJ spoke was a true 90s art form.',
    timeLimitSec: 15,
  },

  // MOVIES & TV
  {
    id: 'movie_cgi_first',
    category: 'MOVIES & TV',
    prompt: 'In 1995, cinema history was made with the release of the first feature-length film created entirely with what?',
    options: [
      '3D Computer Animation (CGI)',
      'Stop-motion clay',
      'Holographic projection',
      'Hand-painted glass cels',
    ],
    correctIndex: 0,
    fact: '1995 ushered in the era of full-length computer-animated feature films.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_dinosaurs',
    category: 'MOVIES & TV',
    prompt: 'A 1993 blockbuster about a prehistoric theme park revolutionized visual effects by blending animatronics with what?',
    options: [
      'Photorealistic CGI creatures',
      'Infrared night-vision film',
      'Miniature paper cutouts',
      'Silent-era double exposure',
    ],
    correctIndex: 0,
    fact: 'That 1993 hit broke box-office records and redefined modern visual effects.',
    timeLimitSec: 15,
  },
  {
    id: 'tv_channel_guide',
    category: 'MOVIES & TV',
    prompt: 'In the 1990s, if you missed your show listing on the scrolling cable TV Guide channel, what did you have to do?',
    options: [
      'Wait for the slow grid to scroll all the way back around',
      'Voice-search it on your smart remote',
      'Check the show on your smartwatch',
      'Press rewind on live broadcast TV',
    ],
    correctIndex: 0,
    fact: 'Looking away for 5 seconds meant waiting another full 2-minute scroll loop!',
    timeLimitSec: 15,
  },
  {
    id: 'movie_bullet_time',
    category: 'MOVIES & TV',
    prompt: 'Which iconic 1999 sci-fi film popularized "bullet time" slow-motion 360-degree camera sweeps?',
    options: [
      'A cyberpunk virtual-reality thriller',
      'A deep-sea submarine drama',
      'A medieval sword-and-sorcery epic',
      'A silent black-and-white comedy',
    ],
    correctIndex: 0,
    fact: 'A ring of still cameras fired in rapid sequence created the famous frozen-time camera swirl.',
    timeLimitSec: 15,
  },

  // GAMES & ARCADE
  {
    id: 'games_3d_leap',
    category: 'GAMES & ARCADE',
    prompt: 'The mid-1990s fifth console generation marked gaming\'s massive leap from 2D sprites into what?',
    options: [
      'Real-time 3D polygonal graphics',
      'Virtual reality contact lenses',
      'Cloud-only server rendering',
      'Black-and-white vector oscilloscopes',
    ],
    correctIndex: 0,
    fact: 'Mid-90s 32-bit and 64-bit consoles brought CD-ROM audio and real-time 3D worlds home.',
    timeLimitSec: 15,
  },
  {
    id: 'games_memory_card',
    category: 'GAMES & ARCADE',
    prompt: 'Before consoles had internal hard drives, where did late-90s players save their RPG progress?',
    options: [
      'Plug-in plastic Memory Cards',
      'Printed barcode receipts',
      'Audio cassette tapes',
      'Cloud accounts over Wi-Fi',
    ],
    correctIndex: 0,
    fact: 'Managing 15 precious save blocks on a tiny plug-in memory card was serious business.',
    timeLimitSec: 15,
  },
  {
    id: 'games_lan_party',
    category: 'GAMES & ARCADE',
    prompt: 'What did late-90s PC gamers haul over to a friend\'s basement for an all-night "LAN Party"?',
    options: [
      'Heavy beige tower PCs and giant CRT monitors',
      'Pocket smartphones and power banks',
      'Satellite dishes and car batteries',
      'Typewriters and fax machines',
    ],
    correctIndex: 0,
    fact: 'Lugging a 40-pound CRT monitor up a flight of stairs was a rite of passage for 90s PC gaming.',
    timeLimitSec: 15,
  },
  {
    id: 'games_cheat_book',
    category: 'GAMES & ARCADE',
    prompt: 'Before online wikis, where did most 90s kids discover secret cheat codes and boss strategies?',
    options: [
      'Printed gaming magazines and cheat-code books',
      'Voice assistants on smart speakers',
      'Live video streams on mobile apps',
      'QR codes printed on cereal boxes',
    ],
    correctIndex: 0,
    fact: 'Monthly strategy magazines and dog-eared cheat books were prized playground treasures.',
    timeLimitSec: 15,
  },

  // SCIENCE & WORLD
  {
    id: 'sci_hubble',
    category: 'SCIENCE & WORLD',
    prompt: 'Launched into low Earth orbit in April 1990, what famous space telescope transformed our view of the cosmos?',
    options: [
      'The Hubble Space Telescope',
      'The Voyager Probe',
      'The Kepler Observatory',
      'The Apollo Lunar Telescope',
    ],
    correctIndex: 0,
    fact: 'After its 1993 mirror servicing mission, Hubble delivered iconic deep-space images.',
    timeLimitSec: 15,
  },
  {
    id: 'sci_dolly',
    category: 'SCIENCE & WORLD',
    prompt: 'Born in Scotland in 1996, what kind of animal was Dolly, the first mammal cloned from an adult cell?',
    options: ['A rabbit', 'A sheep', 'A golden retriever', 'A dolphin'],
    correctIndex: 1,
    fact: 'Dolly the sheep was born at the Roslin Institute in July 1996.',
    timeLimitSec: 15,
  },
  {
    id: 'sci_chunnel',
    category: 'SCIENCE & WORLD',
    prompt: 'Opened in 1994, the Channel Tunnel ("Chunnel") connected Britain to which country beneath the sea?',
    options: ['Spain', 'France', 'Norway', 'Ireland'],
    correctIndex: 1,
    fact: 'At 50.45 km long, the Channel Tunnel has the longest undersea rail section in the world.',
    timeLimitSec: 15,
  },
  {
    id: 'sci_gps',
    category: 'SCIENCE & WORLD',
    prompt: 'Which global satellite navigation network reached full operational capability in the mid-1990s?',
    options: ['GPS', '5G Cellular', 'RadarNet', 'HyperLink'],
    correctIndex: 0,
    fact: 'The 24-satellite GPS constellation reached full operational capability in 1995.',
    timeLimitSec: 15,
  },

  // TOYS & FADS
  {
    id: 'toys_slap_bracelet',
    category: 'TOYS & FADS',
    prompt: 'Which early-90s wrist accessory snapped straight into a coiled bracelet when smacked against your arm?',
    options: [
      'A slap bracelet',
      'A neon pager clip',
      'A jelly watch strap',
      'A holographic cuff',
    ],
    correctIndex: 0,
    fact: 'Built around a flexible steel tape-measure strip, slap bracelets became a huge 1990 school fad.',
    timeLimitSec: 15,
  },
  {
    id: 'toys_plush_tags',
    category: 'TOYS & FADS',
    prompt: 'During the late-90s plush pellet-animal craze, what tiny cardboard detail did collectors obsessively protect in plastic cases?',
    options: [
      'The heart-shaped hang tag',
      'The stitched barcode ribbon',
      'The metallic ear bell',
      'The glow-in-the-dark nose',
    ],
    correctIndex: 0,
    fact: 'Collectors bought snap-on plastic tag protectors believing mint tags would fund college tuition!',
    timeLimitSec: 15,
  },
  {
    id: 'toys_skip_ankle',
    category: 'TOYS & FADS',
    prompt: 'What 90s playground toy looped around one ankle with a tethered wheel that counted how many times you hopped over it?',
    options: [
      'An ankle skip-counter hoop',
      'A spring-loaded pogo ring',
      'A glow-rope boomerang',
      'A magnetic hopscotch disc',
    ],
    correctIndex: 0,
    fact: 'Mechanical counters on the spinning wheel turned driveway skipping into fierce neighborhood high-score battles.',
    timeLimitSec: 15,
  },
  {
    id: 'toys_water_blaster',
    category: 'TOYS & FADS',
    prompt: 'Introduced in 1990, what pressurized backyard summer toy replaced tiny trigger squirt guns with pump-action streams?',
    options: [
      'Air-pressure water blasters',
      'Solar mist cannons',
      'Battery-powered foam hoses',
      'CO2 balloon launchers',
    ],
    correctIndex: 0,
    fact: 'Invented by aerospace engineer Lonnie Johnson, pressurized water blasters dominated 1990s summers.',
    timeLimitSec: 15,
  },
  {
    id: 'toys_inflatable_chair',
    category: 'TOYS & FADS',
    prompt: 'What squeaky, translucent neon piece of furniture was the ultimate late-90s bedroom status symbol?',
    options: [
      'An inflatable clear vinyl chair',
      'A chrome folding hammock',
      'A velvet beanbag sofa',
      'A magnetic floating stool',
    ],
    correctIndex: 0,
    fact: 'Translucent pink, lime, and blue blow-up chairs looked ultra-futuristic—until they met a sharp zipper!',
    timeLimitSec: 15,
  },
  {
    id: 'toys_glow_stars',
    category: 'TOYS & FADS',
    prompt: 'What inexpensive 1990s bedroom decor turned kids\' ceilings into a glowing green galaxy as soon as the lights went off?',
    options: [
      'Glow-in-the-dark plastic stars',
      'Fiber-optic ceiling tiles',
      'Laser constellation bulbs',
      'Neon chalk paint murals',
    ],
    correctIndex: 0,
    fact: 'Phosphorescent plastic stars stuck up with poster putty were a fixture of 90s bedrooms everywhere.',
    timeLimitSec: 15,
  },

  // MORE TECH & WEB
  {
    id: 'tech_floppy_35',
    category: 'TECH & WEB',
    prompt: 'What was the standard storage capacity of a high-density 3.5-inch floppy disk used throughout the 1990s?',
    options: ['1.44 MB', '64 MB', '512 KB', '128 MB'],
    correctIndex: 0,
    fact: '1.44 megabytes could hold dozens of school essays—and today its icon still means "Save"!',
    timeLimitSec: 15,
  },
  {
    id: 'tech_screensaver',
    category: 'TECH & WEB',
    prompt: 'Why did 1990s desktop computers run animated "screensavers" like flying toasters or 3D pipes when left idle?',
    options: [
      'To prevent static images from burning into CRT phosphor',
      'To cool down the floppy disk drive',
      'To keep dial-up modems connected overnight',
      'To defragment the mouse trackball',
    ],
    correctIndex: 0,
    fact: 'Early CRT monitors could suffer permanent ghost burn-in if a bright static screen sat too long.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_trackball_mouse',
    category: 'TECH & WEB',
    prompt: 'Before optical laser mice took over, what maintenance chore kept a 1990s computer mouse rolling smoothly?',
    options: [
      'Popping out the rubber ball to clean lint off the rollers',
      'Refilling its ink-tracking cartridge',
      'Polishing the underside mirror lens',
      'Re-winding the coiled cursor spring',
    ],
    correctIndex: 0,
    fact: 'Twisting open the bottom hatch to scrape dust rings off the tiny rollers was pure 90s PC care.',
    timeLimitSec: 15,
  },
  {
    id: 'tech_pager_code',
    category: 'TECH & WEB',
    prompt: 'In 1990s belt-clip pager slang, what did sending the numeric code "143" to a friend mean?',
    options: ['I Love You', 'Call Me Back', 'Meet At Mall', 'Running Late'],
    correctIndex: 0,
    fact: '1-4-3 matched the letter counts in "I" (1), "Love" (4), and "You" (3) on numeric pagers.',
    timeLimitSec: 15,
  },

  // MORE MUSIC & VIBES
  {
    id: 'music_cd_binder',
    category: 'MUSIC & VIBES',
    prompt: 'How did 90s drivers keep 50+ albums organized on the passenger seat without hauling bulky plastic jewel cases?',
    options: [
      'A zippered fabric CD binder',
      'A dashboard cassette carousel',
      'A magnetic glovebox rack',
      'A stack of mini-vinyl sleeves',
    ],
    correctIndex: 0,
    fact: 'Flipping through a giant zippered CD wallet at a red light was the original road-trip playlist.',
    timeLimitSec: 15,
  },
  {
    id: 'music_hidden_track',
    category: 'MUSIC & VIBES',
    prompt: 'What sneaky audio surprise did many 1990s bands tuck after several minutes of silence at the end of a CD?',
    options: [
      'A secret hidden bonus track',
      'A dial-up modem wallpaper file',
      'A backward cassette rewind tone',
      'A spoken liner-notes quiz',
    ],
    correctIndex: 0,
    fact: 'Leaving a CD playing past track 12 often rewarded listeners with an unlisted studio jam!',
    timeLimitSec: 15,
  },
  {
    id: 'music_boyband_pop',
    category: 'MUSIC & VIBES',
    prompt: 'Late-1990s teen pop exploded worldwide with synchronized choreography, matching outfits, and what kind of vocal groups?',
    options: [
      'Harmony boy bands and girl groups',
      'A cappella barbershop octets',
      'Solo acoustic folk trios',
      'Big-band swing orchestras',
    ],
    correctIndex: 0,
    fact: 'Tight multi-part harmonies and slick music video dance routines ruled late-90s pop radio.',
    timeLimitSec: 15,
  },
  {
    id: 'music_boombox_pencil',
    category: 'MUSIC & VIBES',
    prompt: 'When a cassette player chewed up your favorite tape in the 90s, what desk tool was famously used to wind the ribbon back in?',
    options: [
      'A hexagonal #2 pencil',
      'A plastic ruler edge',
      'A bent paperclip hook',
      'A rubber pink eraser',
    ],
    correctIndex: 0,
    fact: 'A standard pencil fit right into the cassette spool teeth so you could spin loose tape tight again.',
    timeLimitSec: 15,
  },

  // MORE MOVIES & TV
  {
    id: 'tv_vcr_clock',
    category: 'MOVIES & TV',
    prompt: 'What eternally blinking green display on 1990s living-room VCRs became a running joke in almost every household?',
    options: ['12:00', '00:00', '99:99', '88:88'],
    correctIndex: 0,
    fact: 'After any brief power flicker, setting the VCR clock was so tedious most families let "12:00" blink forever.',
    timeLimitSec: 15,
  },
  {
    id: 'tv_after_school',
    category: 'MOVIES & TV',
    prompt: 'In the 1990s, how did fans make sure they didn\'t miss their favorite weekly sitcom while away from home?',
    options: [
      'Programming a blank VHS tape on a timer VCR',
      'Streaming the episode on a tablet later',
      'Downloading a podcast recap',
      'Pausing live broadcast cable for 3 hours',
    ],
    correctIndex: 0,
    fact: 'Setting the VCR timer to the right channel and speed (SP vs. SLP) was high-stakes 90s engineering.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_disaster_boom',
    category: 'MOVIES & TV',
    prompt: 'The late 1990s saw a massive wave of summer blockbuster spectacles centered on tornadoes, asteroids, and what?',
    options: [
      'High-budget disaster epics',
      'Silent slapstick shorts',
      'Black-and-white courtroom plays',
      '3D claymation musicals',
    ],
    correctIndex: 0,
    fact: 'Advancing digital effects made 1996-1998 the golden age of big-screen disaster blockbusters.',
    timeLimitSec: 15,
  },
  {
    id: 'tv_infomercial',
    category: 'MOVIES & TV',
    prompt: 'Late-night 1990s cable television was packed with 30-minute product pitches famous for what classic catchphrase?',
    options: [
      '"But wait — there\'s more!"',
      '"Swipe up to subscribe!"',
      '"Tap the link in bio!"',
      '"Scan this QR code now!"',
    ],
    correctIndex: 0,
    fact: 'Toll-free 1-800 hotlines and "Set it and forget it!" kitchen gadgets defined 2 AM 90s TV.',
    timeLimitSec: 15,
  },

  // MORE GAMES & ARCADE
  {
    id: 'games_split_screen',
    category: 'GAMES & ARCADE',
    prompt: 'During a 4-player 1990s couch multiplayer match on one CRT TV, what unwritten rule did everyone accuse their friends of breaking?',
    options: [
      'Screen-peeking at another player\'s quadrant',
      'Using voice chat on a wireless headset',
      'Lag-switching the fiber router',
      'Downloading patch notes mid-match',
    ],
    correctIndex: 0,
    fact: 'Four tiny corners on a 20-inch CRT meant "No screen-looking!" echoed across every 90s living room.',
    timeLimitSec: 15,
  },
  {
    id: 'games_quarter_line',
    category: 'GAMES & ARCADE',
    prompt: 'In a bustling 1990s arcade, how did you silently call "next game" on a crowded fighting-game cabinet?',
    options: [
      'Placing your quarter on the monitor bezel',
      'Scanning your arcade app QR badge',
      'Signing a digital waitlist tablet',
      'Tapping the coin return three times',
    ],
    correctIndex: 0,
    fact: 'A row of quarters lined up along the glass bezel was the universal arcade queue system.',
    timeLimitSec: 15,
  },
  {
    id: 'games_demo_disc',
    category: 'GAMES & ARCADE',
    prompt: 'How did many late-90s console players test-drive upcoming games before buying them at the store?',
    options: [
      'Playable CD demo discs packed inside magazines',
      'Free weekend cloud-streaming trials',
      'Instant digital storefront downloads',
      'QR codes printed on soda cans',
    ],
    correctIndex: 0,
    fact: 'Kids replayed the same single level on a magazine demo disc dozens of times!',
    timeLimitSec: 15,
  },

  // MORE POP CULTURE & SCIENCE
  {
    id: 'pop_clear_beverages',
    category: 'POP CULTURE',
    prompt: 'In the early 1990s, a quirky marketing craze briefly turned colas, dish soaps, and even electronics what visual style?',
    options: [
      'Crystal-clear and transparent',
      'Matte chalkboard black',
      'Brushed copper steampunk',
      'Camouflage velvet',
    ],
    correctIndex: 0,
    fact: 'From clear cola to see-through landline phones, "transparent" meant ultra-modern in 1992-1993.',
    timeLimitSec: 15,
  },
  {
    id: 'pop_slang_talk_hand',
    category: 'POP CULTURE',
    prompt: 'Which sassy 1990s comeback came with an outstretched palm held up to stop an argument?',
    options: [
      '"Talk to the hand!"',
      '"Check the feed!"',
      '"Mute the mic!"',
      '"Drop the pin!"',
    ],
    correctIndex: 0,
    fact: '"Talk to the hand, \'cause the face ain\'t listenin\'!" was peak mid-90s playground sass.',
    timeLimitSec: 15,
  },
  {
    id: 'sci_mars_rover',
    category: 'SCIENCE & WORLD',
    prompt: 'In July 1997, what shoebox-sized robotic rover became the first wheeled vehicle to rove across the surface of Mars?',
    options: ['Sojourner', 'Curiosity', 'Perseverance', 'Voyager'],
    correctIndex: 0,
    fact: 'Carried by Mars Pathfinder, Sojourner rolled onto Martian soil in 1997 and operated for 83 sols!',
    timeLimitSec: 15,
  },

  // 90s MOVIES
  {
    id: 'movie_jurassic_park',
    category: '90s MOVIES',
    prompt: 'In Steven Spielberg\'s 1993 blockbuster "Jurassic Park", what is the name of the fictional island where the dinosaur park is built?',
    options: ['Isla Nublar', 'Skull Island', 'Isla Sorna', 'Amity Island'],
    correctIndex: 0,
    fact: 'Isla Nublar hosted the original park in Jurassic Park (1993), while Isla Sorna appeared in the 1997 sequel.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_pulp_fiction',
    category: '90s MOVIES',
    prompt: 'Which 1994 Quentin Tarantino crime film weaves together stories of hitmen, a boxer, and a mysterious glowing briefcase?',
    options: ['Pulp Fiction', 'Reservoir Dogs', 'Goodfellas', 'Heat'],
    correctIndex: 0,
    fact: 'Pulp Fiction won the Palme d\'Or at Cannes and the Academy Award for Best Original Screenplay.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_the_matrix',
    category: '90s MOVIES',
    prompt: 'In the 1999 sci-fi hit "The Matrix", which colored pill does Morpheus offer Neo to learn the truth about reality?',
    options: ['The Red Pill', 'The Blue Pill', 'The Green Pill', 'The Silver Pill'],
    correctIndex: 0,
    fact: 'Taking the blue pill returns Neo to his old life, while the red pill shows how deep the rabbit hole goes.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_toy_story',
    category: '90s MOVIES',
    prompt: 'Released in 1995, "Toy Story" follows Woody the cowboy and which newly arrived space-ranger action figure?',
    options: ['Buzz Lightyear', 'Captain Comet', 'Rex Ranger', 'Astro Boy'],
    correctIndex: 0,
    fact: 'Toy Story (1995) was Pixar\'s debut feature and the first entirely computer-animated feature film.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_titanic',
    category: '90s MOVIES',
    prompt: 'James Cameron\'s 1997 epic "Titanic" won how many Academy Awards, tying the all-time Oscar record?',
    options: ['11 Oscars', '7 Oscars', '9 Oscars', '14 Oscars'],
    correctIndex: 0,
    fact: 'Titanic swept 11 Oscars including Best Picture and Best Director, tying Ben-Hur\'s 1959 record.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_clueless',
    category: '90s MOVIES',
    prompt: 'Which 1995 teen comedy starring Alicia Silverstone as Beverly Hills matchmaker Cher Horowitz is loosely based on Jane Austen\'s "Emma"?',
    options: ['Clueless', '10 Things I Hate About You', "She's All That", "Can't Hardly Wait"],
    correctIndex: 0,
    fact: 'Written and directed by Amy Heckerling, Clueless popularized "As if!" and 90s plaid fashion.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_fargo',
    category: '90s MOVIES',
    prompt: 'The Coen brothers\' 1996 dark comedy crime thriller "Fargo" features a pregnant police chief from which snowy state?',
    options: ['Minnesota', 'Montana', 'Wisconsin', 'Michigan'],
    correctIndex: 0,
    fact: 'Frances McDormand won the Best Actress Oscar for playing Brainerd, Minnesota police chief Marge Gunderson.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_goodfellas',
    category: '90s MOVIES',
    prompt: 'Martin Scorsese\'s 1990 mob classic "Goodfellas" chronicles the rise and fall of which real-life mafia associate?',
    options: ['Henry Hill', 'Tony Montana', 'Michael Corleone', 'Frank Costello'],
    correctIndex: 0,
    fact: 'Ray Liotta portrayed Henry Hill alongside Robert De Niro and Joe Pesci, who won Best Supporting Actor.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_shawshank',
    category: '90s MOVIES',
    prompt: 'Which 1994 prison drama based on a Stephen King novella stars Tim Robbins as banker Andy Dufresne?',
    options: ['The Shawshank Redemption', 'The Green Mile', 'Con Air', 'The Fugitive'],
    correctIndex: 0,
    fact: 'Though modest at the box office in 1994, The Shawshank Redemption became a massive VHS rental phenomenon.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_forrest_gump',
    category: '90s MOVIES',
    prompt: 'Which 1994 Best Picture winner opens with a white feather floating through the air onto a bus-stop bench in Savannah, Georgia?',
    options: ['Forrest Gump', 'Saving Private Ryan', 'Apollo 13', 'Big'],
    correctIndex: 0,
    fact: 'Forrest Gump won six Academy Awards, including Best Picture, Best Director, and Best Actor.',
    timeLimitSec: 15,
  },
  {
    id: 'movie_home_alone',
    category: '90s MOVIES',
    prompt: 'In the 1990 holiday comedy "Home Alone", what nickname do burglars Harry and Marv give themselves?',
    options: ['The Wet Bandits', 'The Frosty Crooks', 'The Midnight Burglars', 'The Chimney Gang'],
    correctIndex: 0,
    fact: 'Marv insists on leaving the water running in every house they rob—making them the "Wet Bandits."',
    timeLimitSec: 15,
  },
  {
    id: 'movie_silence_lambs',
    category: '90s MOVIES',
    prompt: 'Which 1991 psychological thriller became only the third film ever to sweep all five major "Big Five" Oscars?',
    options: ['The Silence of the Lambs', 'Se7en', 'Misery', 'Cape Fear'],
    correctIndex: 0,
    fact: 'The Silence of the Lambs won Best Picture, Director, Actor, Actress, and Adapted Screenplay in 1992.',
    timeLimitSec: 15,
  },

  // 90s ACTORS
  {
    id: 'actor_tom_hanks',
    category: '90s ACTORS',
    prompt: 'Which actor won back-to-back Best Actor Oscars in the 1990s for "Philadelphia" (1993) and "Forrest Gump" (1994)?',
    options: ['Tom Hanks', 'Kevin Costner', 'Denzel Washington', 'Robin Williams'],
    correctIndex: 0,
    fact: 'Tom Hanks joined Spencer Tracy as only the second actor in history to win consecutive Best Actor Oscars.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_sandra_bullock',
    category: '90s ACTORS',
    prompt: 'Which actress broke out in 1994 playing Annie Porter, the passenger who keeps a booby-trapped bus above 50 mph in "Speed"?',
    options: ['Sandra Bullock', 'Meg Ryan', 'Cameron Diaz', 'Drew Barrymore'],
    correctIndex: 0,
    fact: 'Speed propelled Sandra Bullock into 90s A-list stardom alongside hits like While You Were Sleeping.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_will_smith',
    category: '90s ACTORS',
    prompt: 'Before saving Earth in "Independence Day" (1996) and "Men in Black" (1997), Will Smith starred in which iconic 90s sitcom?',
    options: ['The Fresh Prince of Bel-Air', 'Family Matters', 'Martin', 'Living Single'],
    correctIndex: 0,
    fact: 'The Fresh Prince of Bel-Air ran for six seasons from 1990 to 1996 and launched Will Smith\'s film career.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_julia_roberts',
    category: '90s ACTORS',
    prompt: 'Which actress became a top 1990s rom-com box-office star with "Pretty Woman", "My Best Friend\'s Wedding", and "Notting Hill"?',
    options: ['Julia Roberts', 'Nicole Kidman', 'Michelle Pfeiffer', 'Winona Ryder'],
    correctIndex: 0,
    fact: 'Pretty Woman (1990) earned Julia Roberts an Oscar nomination and cemented her as a decade-defining star.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_keanu_reeves',
    category: '90s ACTORS',
    prompt: 'Which 1990s action star played FBI agent Johnny Utah in "Point Break", Jack Traven in "Speed", and Neo in "The Matrix"?',
    options: ['Keanu Reeves', 'Nicolas Cage', 'Brad Pitt', 'Christian Slater'],
    correctIndex: 0,
    fact: 'Keanu Reeves anchored three of the 1990s\' most influential action classics across the whole decade.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_leo_dicaprio',
    category: '90s ACTORS',
    prompt: 'Before "Titanic" (1997), Leonardo DiCaprio earned his first Oscar nomination for which 1993 drama opposite Johnny Depp?',
    options: ["What's Eating Gilbert Grape", 'The Basketball Diaries', 'Romeo + Juliet', 'The Quick and the Dead'],
    correctIndex: 0,
    fact: 'At age 19, DiCaprio received a Best Supporting Actor nomination for playing Arnie Grape.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_jim_carrey',
    category: '90s ACTORS',
    prompt: 'In a historic 1994 comedy streak, Jim Carrey starred in "Ace Ventura", "Dumb and Dumber", and which green-faced comedy?',
    options: ['The Mask', 'Liar Liar', 'The Cable Guy', 'Batman Forever'],
    correctIndex: 0,
    fact: 'All three 1994 Jim Carrey comedies became massive box-office smashes in a single calendar year.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_denzel_washington',
    category: '90s ACTORS',
    prompt: 'Which acclaimed actor earned 1990s Oscar nominations for playing "Malcolm X" (1992) and boxer Rubin Carter in "The Hurricane" (1999)?',
    options: ['Denzel Washington', 'Morgan Freeman', 'Samuel L. Jackson', 'Laurence Fishburne'],
    correctIndex: 0,
    fact: 'Denzel Washington also headlined 90s hits like Philadelphia, Crimson Tide, and The Pelican Brief.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_robin_williams',
    category: '90s ACTORS',
    prompt: 'Which beloved actor voiced the Genie in 1992\'s "Aladdin" and won a 1998 Best Supporting Actor Oscar for "Good Will Hunting"?',
    options: ['Robin Williams', 'Steve Martin', 'Bill Murray', 'Eddie Murphy'],
    correctIndex: 0,
    fact: 'Robin Williams also starred in 90s favorites Hook, Mrs. Doubtfire, and Jumanji.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_jodie_foster',
    category: '90s ACTORS',
    prompt: 'Which actress won her second Academy Award for portraying FBI trainee Clarice Starling in 1991\'s "The Silence of the Lambs"?',
    options: ['Jodie Foster', 'Sigourney Weaver', 'Meryl Streep', 'Demi Moore'],
    correctIndex: 0,
    fact: 'Jodie Foster won Best Actress at age 29, following her earlier win for The Accused.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_samuel_l_jackson',
    category: '90s ACTORS',
    prompt: 'Which actor delivered the unforgettable Ezekiel 25:17 speech as hitman Jules Winnfield in 1994\'s "Pulp Fiction"?',
    options: ['Samuel L. Jackson', 'Ving Rhames', 'Wesley Snipes', 'Danny Glover'],
    correctIndex: 0,
    fact: 'Samuel L. Jackson earned a Best Supporting Actor Oscar nomination and became one of cinema\'s top stars.',
    timeLimitSec: 15,
  },
  {
    id: 'actor_kate_winslet',
    category: '90s ACTORS',
    prompt: 'Which British actress starred opposite Leonardo DiCaprio as Rose DeWitt Bukater in 1997\'s "Titanic"?',
    options: ['Kate Winslet', 'Gwyneth Paltrow', 'Claire Danes', 'Rachel Weisz'],
    correctIndex: 0,
    fact: 'At 22, Kate Winslet became the youngest person at the time to receive two Oscar nominations.',
    timeLimitSec: 15,
  },

  // 90s BANDS
  {
    id: 'band_nirvana',
    category: '90s BANDS',
    prompt: 'Which Seattle grunge trio\'s 1991 album "Nevermind" featured "Smells Like Teen Spirit" and reshaped rock radio?',
    options: ['Nirvana', 'Soundgarden', 'Alice in Chains', 'Mudhoney'],
    correctIndex: 0,
    fact: 'Kurt Cobain, Krist Novoselic, and Dave Grohl catapulted alternative rock into the 1990s mainstream.',
    timeLimitSec: 15,
  },
  {
    id: 'band_pearl_jam',
    category: '90s BANDS',
    prompt: 'Led by frontman Eddie Vedder, which Seattle band released the landmark 1991 debut album "Ten" featuring "Alive" and "Jeremy"?',
    options: ['Pearl Jam', 'Stone Temple Pilots', 'Foo Fighters', 'Smashing Pumpkins'],
    correctIndex: 0,
    fact: 'Ten stayed on the Billboard 200 for nearly five years and went 13x Platinum in the United States.',
    timeLimitSec: 15,
  },
  {
    id: 'band_tlc',
    category: '90s BANDS',
    prompt: 'Which iconic 1990s R&B and hip-hop trio scored massive #1 hits with "Waterfalls", "Creep", and "No Scrubs"?',
    options: ['TLC', 'En Vogue', 'SWV', 'Salt-N-Pepa'],
    correctIndex: 0,
    fact: 'T-Boz, Left Eye, and Chilli\'s 1994 album CrazySexyCool became the first girl-group album certified Diamond in the US.',
    timeLimitSec: 15,
  },
  {
    id: 'band_spice_girls',
    category: '90s BANDS',
    prompt: 'Which British pop quintet championed "Girl Power" and topped charts in over 30 countries with their 1996 debut single "Wannabe"?',
    options: ['Spice Girls', 'All Saints', 'B*Witched', 'Ace of Base'],
    correctIndex: 0,
    fact: 'Scary, Sporty, Baby, Ginger, and Posh became the best-selling girl group of all time.',
    timeLimitSec: 15,
  },
  {
    id: 'band_backstreet_boys',
    category: '90s BANDS',
    prompt: 'Which Orlando-formed vocal group released the 1999 blockbuster album "Millennium", led by the smash "I Want It That Way"?',
    options: ['Backstreet Boys', '*NSYNC', '98 Degrees', 'Boyz II Men'],
    correctIndex: 0,
    fact: 'Millennium sold over 1.13 million copies in its first US week—a record at the time.',
    timeLimitSec: 15,
  },
  {
    id: 'band_green_day',
    category: '90s BANDS',
    prompt: 'Which California punk-rock trio broke into the mainstream in 1994 with the Diamond-selling album "Dookie" and "Basket Case"?',
    options: ['Green Day', 'Blink-182', 'The Offspring', 'Rancid'],
    correctIndex: 0,
    fact: 'Dookie won the Grammy for Best Alternative Music Performance and revived pop-punk worldwide.',
    timeLimitSec: 15,
  },
  {
    id: 'band_no_doubt',
    category: '90s BANDS',
    prompt: 'Fronted by Gwen Stefani, which ska-punk band topped charts worldwide with the 1996 breakup ballad "Don\'t Speak"?',
    options: ['No Doubt', 'Sublime', 'Garbage', 'The Cranberries'],
    correctIndex: 0,
    fact: 'No Doubt\'s 1995 album Tragic Kingdom sold over 16 million copies globally.',
    timeLimitSec: 15,
  },
  {
    id: 'band_radiohead',
    category: '90s BANDS',
    prompt: 'Which English rock band followed up their hit "Creep" with the critically acclaimed 1997 album "OK Computer"?',
    options: ['Radiohead', 'Blur', 'Pulp', 'The Verve'],
    correctIndex: 0,
    fact: 'OK Computer was later inducted into the US Library of Congress National Recording Registry.',
    timeLimitSec: 15,
  },
  {
    id: 'band_oasis',
    category: '90s BANDS',
    prompt: 'Led by brothers Noel and Liam Gallagher, which Manchester Britpop band released the 1995 anthem "Wonderwall"?',
    options: ['Oasis', 'Blur', 'Suede', 'Supergrass'],
    correctIndex: 0,
    fact: '(What\'s the Story) Morning Glory? became one of the best-selling albums in UK chart history.',
    timeLimitSec: 15,
  },
  {
    id: 'band_boyz_ii_men',
    category: '90s BANDS',
    prompt: 'Which Philadelphia R&B vocal quartet dominated 1990s charts with "End of the Road" and "I\'ll Make Love to You"?',
    options: ['Boyz II Men', 'Jodeci', 'New Edition', 'Blackstreet'],
    correctIndex: 0,
    fact: 'Boyz II Men spent a combined 50 weeks at #1 on the Billboard Hot 100 during the 1990s.',
    timeLimitSec: 15,
  },
  {
    id: 'band_wu_tang',
    category: '90s BANDS',
    prompt: 'Which Staten Island hip-hop collective shook up 1993 rap with "Enter the Wu-Tang (36 Chambers)" and "C.R.E.A.M."?',
    options: ['Wu-Tang Clan', 'A Tribe Called Quest', 'OutKast', 'Public Enemy'],
    correctIndex: 0,
    fact: 'The nine-member crew launched solo careers for RZA, Method Man, Ghostface Killah, Raekwon, and more.',
    timeLimitSec: 15,
  },
  {
    id: 'band_weezer',
    category: '90s BANDS',
    prompt: 'Which alt-rock band debuted in 1994 with the self-titled "Blue Album", featuring "Buddy Holly" and "Say It Ain\'t So"?',
    options: ['Weezer', 'Pavement', 'Third Eye Blind', 'Beck'],
    correctIndex: 0,
    fact: 'Spike Jonze\'s retro music video for "Buddy Holly" was even bundled on the Windows 95 CD-ROM!',
    timeLimitSec: 15,
  },

  // 90s SPORTS
  {
    id: 'sport_jordan_bulls',
    category: '90s SPORTS',
    prompt: 'How many NBA championships did Michael Jordan and the Chicago Bulls win during the 1990s?',
    options: ['6 championships', '4 championships', '5 championships', '8 championships'],
    correctIndex: 0,
    fact: 'The Bulls completed two iconic three-peats (1991-1993 and 1996-1998), with Jordan winning all 6 Finals MVPs.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_dream_team',
    category: '90s SPORTS',
    prompt: 'At the 1992 Barcelona Olympics, what nickname was given to the star-studded USA Men\'s Basketball team featuring Jordan, Magic, and Bird?',
    options: ['The Dream Team', 'The Gold Squad', 'The Fab Five', 'The All-Star Express'],
    correctIndex: 0,
    fact: 'The 1992 Dream Team was the first US Olympic roster with active NBA players and won by an average of 43.8 points.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_wayne_gretzky',
    category: '90s SPORTS',
    prompt: 'In 1994, hockey legend Wayne Gretzky broke Gordie Howe\'s NHL record for career goals while playing for which team?',
    options: ['Los Angeles Kings', 'Edmonton Oilers', 'New York Rangers', 'St. Louis Blues'],
    correctIndex: 0,
    fact: 'Gretzky scored goal #802 as a King in March 1994 and retired in 1999 with 894 regular-season goals.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_1996_olympics',
    category: '90s SPORTS',
    prompt: 'Which US city hosted the Centennial 1996 Summer Olympic Games, where Kerri Strug vaulted on an injured ankle and Michael Johnson won double gold?',
    options: ['Atlanta', 'Los Angeles', 'Chicago', 'Miami'],
    correctIndex: 0,
    fact: 'Muhammad Ali lit the Olympic cauldron in Atlanta, and Michael Johnson shattered the 200m world record in 19.32s.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_1999_wwc',
    category: '90s SPORTS',
    prompt: 'Which US soccer star famously celebrated after scoring the winning penalty kick in the 1999 Women\'s World Cup Final?',
    options: ['Brandi Chastain', 'Mia Hamm', 'Abby Wambach', 'Kristine Lilly'],
    correctIndex: 0,
    fact: 'Over 90,000 fans packed the Rose Bowl in Pasadena as the USWNT defeated China in a dramatic shootout.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_ken_griffey',
    category: '90s SPORTS',
    prompt: 'Famous for his sweet left-handed swing and backwards cap, Ken Griffey Jr. spent the 1990s starring in center field for which MLB team?',
    options: ['Seattle Mariners', 'Cincinnati Reds', 'New York Yankees', 'Atlanta Braves'],
    correctIndex: 0,
    fact: 'Griffey Jr. won 10 straight Gold Gloves in the 1990s and was the unanimous 1997 AL MVP.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_cowboys_90s',
    category: '90s SPORTS',
    prompt: 'Led by Troy Aikman, Emmitt Smith, and Michael Irvin, which NFL franchise won three Super Bowls in four seasons during the 1990s?',
    options: ['Dallas Cowboys', 'San Francisco 49ers', 'Green Bay Packers', 'Denver Broncos'],
    correctIndex: 0,
    fact: 'The Cowboys captured Super Bowls XXVII, XXVIII, and XXX between January 1993 and January 1996.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_bulls_72',
    category: '90s SPORTS',
    prompt: 'During the 1995-96 NBA season, the Chicago Bulls set a then-NBA record with how many regular-season wins?',
    options: ['72 wins', '69 wins', '70 wins', '66 wins'],
    correctIndex: 0,
    fact: 'The 72-10 Bulls record stood for 20 years until the 2015-16 Golden State Warriors won 73 games.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_tiger_masters',
    category: '90s SPORTS',
    prompt: 'In April 1997, a 21-year-old Tiger Woods won his first Masters Tournament at Augusta National by a record margin of how many strokes?',
    options: ['12 strokes', '5 strokes', '8 strokes', '15 strokes'],
    correctIndex: 0,
    fact: 'Tiger Woods finished at 18-under 270, becoming the youngest Masters champion in history.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_cal_ripken',
    category: '90s SPORTS',
    prompt: 'In September 1995, Baltimore Orioles shortstop Cal Ripken Jr. broke Lou Gehrig\'s record by playing in his 2,131st consecutive what?',
    options: ['MLB game', 'Inning pitched', 'Hit streak', 'Home run derby'],
    correctIndex: 0,
    fact: 'Ripken\'s "Iron Man" streak eventually reached 2,632 consecutive games before he sat out in 1998.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_1994_world_cup',
    category: '90s SPORTS',
    prompt: 'Which country won the 1994 FIFA World Cup hosted in the United States, defeating Italy in the final\'s first-ever penalty shootout?',
    options: ['Brazil', 'Germany', 'Argentina', 'France'],
    correctIndex: 0,
    fact: 'Brazil claimed their fourth World Cup trophy at the Rose Bowl in Pasadena, California.',
    timeLimitSec: 15,
  },
  {
    id: 'sport_steffi_graf',
    category: '90s SPORTS',
    prompt: 'Which tennis superstar won 14 of her 22 Grand Slam singles titles during the 1990s, including three straight Wimbledons from 1991 to 1993?',
    options: ['Steffi Graf', 'Monica Seles', 'Martina Hingis', 'Venus Williams'],
    correctIndex: 0,
    fact: 'Steffi Graf spent a record 377 total weeks ranked World No. 1 before retiring in 1999.',
    timeLimitSec: 15,
  },

  ...MOVIES_AND_ACTORS_PACK,
  ...MUSIC_AND_SPORTS_PACK,
  ...TV_GAMES_TECH_POP_PACK,
];

export const AUDIO_CHALLENGE_QUESTIONS: TriviaQuestion[] = [
  {
    id: 'audio_sitcom',
    category: 'AUDIO CHALLENGE',
    prompt: 'LISTEN UP! Which iconic 1990s TV archetype does this funky slap-bass jingle belong to?',
    options: [
      'A Prime-Time Family Sitcom Intro',
      'A Late-Night Weather Forecast',
      'A Midnight Horror Anthology',
      'A 16-Bit Space Shooter Boss',
    ],
    correctIndex: 0,
    fact: 'Bouncy FM slap bass and brass stabs were the signature sound of 90s network sitcoms!',
    audioClip: 'sitcom_slap_bass',
    timeLimitSec: 20,
  },
  {
    id: 'audio_platformer',
    category: 'AUDIO CHALLENGE',
    prompt: 'NAME THAT 90s VIBE! Where would you hear this upbeat 16-bit chiptune groove?',
    options: [
      'A 16-Bit Side-Scrolling Platformer',
      'A Courtroom Drama Closing Theme',
      'A Slow-Dance Prom Ballad',
      'A Morning News Traffic Report',
    ],
    correctIndex: 0,
    fact: 'Bright pulse-wave leads and brisk triangle basslines defined golden-era 16-bit stages.',
    audioClip: 'platformer_16bit',
    timeLimitSec: 20,
  },
  {
    id: 'audio_paranormal',
    category: 'AUDIO CHALLENGE',
    prompt: 'TUNE IN! This eerie whistling synth motif fits which classic 1990s television genre?',
    options: [
      'A Saturday Morning Cooking Show',
      'A Late-Night Sci-Fi Conspiracy Show',
      'An Extreme Skateboarding Commercial',
      'A Daytime Quiz Show Bonus Round',
    ],
    correctIndex: 1,
    fact: 'Echoing sine whistles and minor pads set the spooky tone for 90s paranormal TV.',
    audioClip: 'paranormal_mystery',
    timeLimitSec: 20,
  },
  {
    id: 'audio_dialup',
    category: 'AUDIO CHALLENGE',
    prompt: 'RETRO SOUND CHECK! What unforgettable 1990s tech ritual made a screechy handshake like this?',
    options: [
      'A 56K Dial-Up Internet Modem',
      'A Microwave Popcorn Timer',
      'A Cassette Tape Auto-Reverse',
      'A Pinball Tilt Alarm',
    ],
    correctIndex: 0,
    fact: 'Those chirps and static bursts negotiated data rates over standard home phone lines!',
    audioClip: 'dialup_handshake',
    timeLimitSec: 20,
  },
  {
    id: 'audio_cartoon',
    category: 'AUDIO CHALLENGE',
    prompt: 'CRANK THE VOLUME! This heroic synth-rock fanfare screams which 1990s staple?',
    options: [
      'A Saturday Morning Action Cartoon',
      'A Botanical Gardening Documentary',
      'A Silent Elevator Muzak Loop',
      'A Late-Night Infomercial Hotline',
    ],
    correctIndex: 0,
    fact: 'Driving power-chord synth riffs got kids glued to the living room rug every Saturday at 9 AM.',
    audioClip: 'saturday_cartoon',
    timeLimitSec: 20,
  },
  {
    id: 'audio_arcade_racer',
    category: 'AUDIO CHALLENGE',
    prompt: 'FEEL THE BEAT! Which 1990s neon experience matches this pulsing Eurodance synth track?',
    options: [
      'A 90s Arcade Racing Cabinet',
      'A Library Microfilm Reader',
      'A Classical Acoustic Guitar Recital',
      'A Historical Battlefield Documentary',
    ],
    correctIndex: 0,
    fact: 'Pumping four-on-the-floor beats and octave bass fueled 90s coin-op arcade racers.',
    audioClip: 'arcade_eurodance',
    timeLimitSec: 20,
  },
];

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Picks N standard questions with strong category diversity across all 90s topics
 * (at least one from each distinct category before drawing additional random picks).
 */
function pickBalancedStandardQuestions(count: number): TriviaQuestion[] {
  const byCat = new Map<string, TriviaQuestion[]>();
  for (const q of shuffle(STANDARD_QUESTIONS)) {
    const list = byCat.get(q.category) ?? [];
    list.push(q);
    byCat.set(q.category, list);
  }

  const picked: TriviaQuestion[] = [];
  const categories = shuffle(Array.from(byCat.keys()));

  // Round-robin through shuffled categories so every run hits a wide mix of 90s topics
  while (picked.length < count) {
    let addedAny = false;
    for (const cat of categories) {
      if (picked.length >= count) break;
      const bucket = byCat.get(cat);
      if (bucket && bucket.length > 0) {
        picked.push(bucket.pop()!);
        addedAny = true;
      }
    }
    if (!addedAny) break;
  }

  return shuffle(picked);
}

/**
 * Builds a fresh 12-question run: 9 category-balanced shuffled standard 90s trivia questions
 * plus 3 shuffled special Audio Clip Challenge rounds at slots 4, 8, and 11 (1-based).
 */
export function buildRunDeck(): TriviaQuestion[] {
  const standard = pickBalancedStandardQuestions(9);
  const audio = shuffle(AUDIO_CHALLENGE_QUESTIONS).slice(0, 3);

  const deck: TriviaQuestion[] = [
    standard[0],
    standard[1],
    standard[2],
    audio[0],
    standard[3],
    standard[4],
    standard[5],
    audio[1],
    standard[6],
    standard[7],
    audio[2],
    standard[8],
  ];

  // Also shuffle answer option order per question while updating correctIndex!
  return deck.map((q) => {
    const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.correctIndex }));
    const mixed = shuffle(indexed);
    const newCorrect = mixed.findIndex((item) => item.isCorrect) as 0 | 1 | 2 | 3;
    return {
      ...q,
      options: [mixed[0].text, mixed[1].text, mixed[2].text, mixed[3].text],
      correctIndex: newCorrect,
    };
  });
}

export const LIGHTNING_QUESTIONS: LightningQuestion[] = [
  {
    id: 'lt_start_year',
    prompt: 'What year did the 1990s begin?',
    options: ['1990', '1989', '1991', '1992'],
    correctIndex: 0,
  },
  {
    id: 'lt_be_kind',
    prompt: 'VHS sticker: "Be Kind, ..."',
    options: ['Rewind', 'Eject', 'Pause', 'Record'],
    correctIndex: 0,
  },
  {
    id: 'lt_first_sms',
    prompt: 'First 1992 SMS text message said?',
    options: ['Merry Christmas', 'Hello World', 'Happy New Year', 'Good Morning'],
    correctIndex: 0,
  },
  {
    id: 'lt_slammer',
    prompt: 'Heavy disc in 90s milk-cap games?',
    options: ['Slammer', 'Spinner', 'Bouncer', 'Striker'],
    correctIndex: 0,
  },
  {
    id: 'lt_grunge_city',
    prompt: 'US capital of 1990s grunge rock?',
    options: ['Seattle', 'Miami', 'Boston', 'Austin'],
    correctIndex: 0,
  },
  {
    id: 'lt_dolly',
    prompt: 'Cloned 1996 mammal Dolly was a...?',
    options: ['Sheep', 'Rabbit', 'Goat', 'Dolphin'],
    correctIndex: 0,
  },
  {
    id: 'lt_dvd',
    prompt: 'Shiny 90s disc that replaced VHS?',
    options: ['DVD', 'Floppy', 'Vinyl', 'Cassette'],
    correctIndex: 0,
  },
  {
    id: 'lt_dialup',
    prompt: '56K modems dialed over what line?',
    options: ['Phone line', 'TV antenna', 'Power cord', 'Fiber cable'],
    correctIndex: 0,
  },
  {
    id: 'lt_macarena',
    prompt: '1996 dance craze with palm flips?',
    options: ['Macarena', 'Tango', 'Waltz', 'Salsa'],
    correctIndex: 0,
  },
  {
    id: 'lt_bag_of_chips',
    prompt: '90s slang: "All that and a bag of..."?',
    options: ['Chips', 'Fries', 'Candy', 'Coins'],
    correctIndex: 0,
  },
  {
    id: 'lt_hubble',
    prompt: 'Space telescope launched in 1990?',
    options: ['Hubble', 'Voyager', 'Kepler', 'Apollo'],
    correctIndex: 0,
  },
  {
    id: 'lt_mp3',
    prompt: 'Hit compressed audio file of late 90s?',
    options: ['MP3', 'VHS', 'CRT', 'DOS'],
    correctIndex: 0,
  },
  {
    id: 'lt_chunnel',
    prompt: '1994 Chunnel linked Britain and...?',
    options: ['France', 'Spain', 'Norway', 'Ireland'],
    correctIndex: 0,
  },
  {
    id: 'lt_antiskip',
    prompt: '90s portable CD feature: "Anti-..."?',
    options: ['Skip', 'Static', 'Glitch', 'Freeze'],
    correctIndex: 0,
  },
  {
    id: 'lt_y2k',
    prompt: '"99" rolling to "00" computer scare?',
    options: ['Y2K Bug', 'Z99 Glitch', 'M2K Virus', 'X90 Crash'],
    correctIndex: 0,
  },
  {
    id: 'lt_usb',
    prompt: 'USB stands for Universal Serial...?',
    options: ['Bus', 'Byte', 'Band', 'Bridge'],
    correctIndex: 0,
  },
  {
    id: 'lt_flannel',
    prompt: 'Plaid flannel & combat boots style?',
    options: ['Grunge', 'Disco', 'Baroque', 'Preppy'],
    correctIndex: 0,
  },
  {
    id: 'lt_lan_party',
    prompt: '90s PC gamers hauled CRTs to a...?',
    options: ['LAN Party', 'Cloud Hub', 'Wi-Fi Cafe', 'Fax Club'],
    correctIndex: 0,
  },
  {
    id: 'lt_floppy_size',
    prompt: '3.5-inch floppy disk capacity?',
    options: ['1.44 MB', '64 MB', '1 GB', '256 MB'],
    correctIndex: 0,
  },
  {
    id: 'lt_vcr_blink',
    prompt: 'Unset 90s VCR clock blinked...?',
    options: ['12:00', '99:99', '06:00', '24:00'],
    correctIndex: 0,
  },
  {
    id: 'lt_pager_143',
    prompt: '90s pager code "143" meant?',
    options: ['I Love You', 'Call Home', 'See Ya', 'Good Luck'],
    correctIndex: 0,
  },
  {
    id: 'lt_pencil_tape',
    prompt: 'Desk tool used to rewind cassettes?',
    options: ['Pencil', 'Stapler', 'Ruler', 'Eraser'],
    correctIndex: 0,
  },
  {
    id: 'lt_slap_wrist',
    prompt: 'Coiled wrist toy snapped on arm?',
    options: ['Slap bracelet', 'Yo-yo strap', 'Snap watch', 'Ring pop'],
    correctIndex: 0,
  },
  {
    id: 'lt_arcade_next',
    prompt: 'Placed on arcade bezel for "next"?',
    options: ['A quarter', 'A ticket', 'A sticker', 'A pencil'],
    correctIndex: 0,
  },
  {
    id: 'lt_talk_hand',
    prompt: '90s comeback: "Talk to the ...!"',
    options: ['Hand', 'Wall', 'Phone', 'Screen'],
    correctIndex: 0,
  },
  {
    id: 'lt_sojourner',
    prompt: 'First Mars rover landed in 1997?',
    options: ['Sojourner', 'Apollo', 'Pioneer', 'Mariner'],
    correctIndex: 0,
  },
  {
    id: 'lt_glow_ceiling',
    prompt: '90s bedroom ceiling night decor?',
    options: ['Glow stars', 'Neon tubes', 'Disco balls', 'LED strips'],
    correctIndex: 0,
  },
  {
    id: 'lt_cd_wallet',
    prompt: '90s car storage for 50+ discs?',
    options: ['CD binder', 'USB stick', 'Vinyl crate', 'SD tray'],
    correctIndex: 0,
  },
  {
    id: 'lt_screen_peek',
    prompt: '4-player split-screen foul play?',
    options: ['Screen-peeking', 'Stream-sniping', 'Mod-hacking', 'Lag-spiking'],
    correctIndex: 0,
  },
  {
    id: 'lt_infomercial',
    prompt: 'Late-night TV line: "But wait, ...!"',
    options: ["There's more", 'Tap below', 'Order twice', 'Swipe right'],
    correctIndex: 0,
  },

  // 90s MOVIES (LIGHTNING)
  {
    id: 'lt_jurassic_island',
    prompt: 'Island in 1993\'s "Jurassic Park"?',
    options: ['Isla Nublar', 'Skull Island', 'Amity Island', 'Bikini Atoll'],
    correctIndex: 0,
  },
  {
    id: 'lt_matrix_pill',
    prompt: 'Truth pill color in "The Matrix"?',
    options: ['Red', 'Blue', 'Green', 'Yellow'],
    correctIndex: 0,
  },
  {
    id: 'lt_toy_story_ranger',
    prompt: 'Space ranger in 1995\'s "Toy Story"?',
    options: ['Buzz Lightyear', 'Astro Boy', 'Flash Gordon', 'Captain Rex'],
    correctIndex: 0,
  },
  {
    id: 'lt_clueless_lead',
    prompt: 'Beverly Hills lead in "Clueless"?',
    options: ['Cher Horowitz', 'Regina George', 'Elle Woods', 'Kat Stratford'],
    correctIndex: 0,
  },
  {
    id: 'lt_home_alone_thieves',
    prompt: 'Burglar duo in "Home Alone"?',
    options: ['Wet Bandits', 'Snow Crooks', 'Night Owls', 'Ice Gang'],
    correctIndex: 0,
  },
  {
    id: 'lt_titanic_oscars',
    prompt: 'How many Oscars did "Titanic" win?',
    options: ['11', '7', '9', '14'],
    correctIndex: 0,
  },

  // 90s ACTORS (LIGHTNING)
  {
    id: 'lt_hanks_gump',
    prompt: 'Star of 1994\'s "Forrest Gump"?',
    options: ['Tom Hanks', 'Brad Pitt', 'Tom Cruise', 'Mel Gibson'],
    correctIndex: 0,
  },
  {
    id: 'lt_bullock_speed',
    prompt: 'Actress who drove the bus in "Speed"?',
    options: ['Sandra Bullock', 'Julia Roberts', 'Meg Ryan', 'Cameron Diaz'],
    correctIndex: 0,
  },
  {
    id: 'lt_smith_belair',
    prompt: 'Star of "Fresh Prince of Bel-Air"?',
    options: ['Will Smith', 'Eddie Murphy', 'Chris Rock', 'Martin Lawrence'],
    correctIndex: 0,
  },
  {
    id: 'lt_carrey_mask',
    prompt: 'Star of 1994\'s "The Mask"?',
    options: ['Jim Carrey', 'Adam Sandler', 'Mike Myers', 'Ben Stiller'],
    correctIndex: 0,
  },
  {
    id: 'lt_keanu_neo',
    prompt: 'Actor who played Neo in "The Matrix"?',
    options: ['Keanu Reeves', 'Johnny Depp', 'Nicolas Cage', 'Matt Damon'],
    correctIndex: 0,
  },
  {
    id: 'lt_roberts_pretty',
    prompt: 'Star of 1990\'s "Pretty Woman"?',
    options: ['Julia Roberts', 'Nicole Kidman', 'Demi Moore', 'Winona Ryder'],
    correctIndex: 0,
  },

  // 90s BANDS (LIGHTNING)
  {
    id: 'lt_nirvana_album',
    prompt: 'Nirvana\'s 1991 breakthrough album?',
    options: ['Nevermind', 'Ten', 'Dookie', 'Superunknown'],
    correctIndex: 0,
  },
  {
    id: 'lt_spice_debut',
    prompt: 'Spice Girls\' 1996 smash debut?',
    options: ['Wannabe', 'Waterfalls', 'Wonderwall', 'Macarena'],
    correctIndex: 0,
  },
  {
    id: 'lt_tlc_hit',
    prompt: '90s trio behind "Waterfalls"?',
    options: ['TLC', 'SWV', 'En Vogue', "Destiny's Child"],
    correctIndex: 0,
  },
  {
    id: 'lt_oasis_hit',
    prompt: 'Oasis\'s 1995 Britpop anthem?',
    options: ['Wonderwall', 'Creep', 'Basket Case', 'Black Hole Sun'],
    correctIndex: 0,
  },
  {
    id: 'lt_green_day_1994',
    prompt: 'Green Day\'s 1994 punk-rock album?',
    options: ['Dookie', 'Bleach', 'OK Computer', 'Tragic Kingdom'],
    correctIndex: 0,
  },
  {
    id: 'lt_no_doubt_singer',
    prompt: 'Lead singer of 90s band No Doubt?',
    options: ['Gwen Stefani', 'Alanis Morissette', 'Sheryl Crow', 'Shirley Manson'],
    correctIndex: 0,
  },

  // 90s SPORTS (LIGHTNING)
  {
    id: 'lt_jordan_rings',
    prompt: '90s NBA titles won by Michael Jordan?',
    options: ['6', '4', '5', '8'],
    correctIndex: 0,
  },
  {
    id: 'lt_1996_olympics',
    prompt: 'Host city of the 1996 Olympics?',
    options: ['Atlanta', 'Sydney', 'Barcelona', 'Seoul'],
    correctIndex: 0,
  },
  {
    id: 'lt_gretzky_nickname',
    prompt: 'Wayne Gretzky\'s famous nickname?',
    options: ['The Great One', 'Mr. Hockey', 'The Rocket', 'Captain Clutch'],
    correctIndex: 0,
  },
  {
    id: 'lt_1999_wwc',
    prompt: 'Won the 1999 Women\'s World Cup?',
    options: ['USA', 'China', 'Brazil', 'Norway'],
    correctIndex: 0,
  },
  {
    id: 'lt_griffey_team',
    prompt: 'Ken Griffey Jr.\'s 90s MLB team?',
    options: ['Mariners', 'Yankees', 'Cubs', 'Dodgers'],
    correctIndex: 0,
  },
  {
    id: 'lt_dream_team_year',
    prompt: 'Year the NBA "Dream Team" won gold?',
    options: ['1992', '1996', '1990', '1994'],
    correctIndex: 0,
  },
];

/**
 * Builds a shuffled rapid-fire deck for the 10-second Lightning Round,
 * randomizing both question order and option order.
 */
export function buildLightningDeck(): LightningQuestion[] {
  return shuffle(LIGHTNING_QUESTIONS).map((q) => {
    const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.correctIndex }));
    const mixed = shuffle(indexed);
    const newCorrect = mixed.findIndex((item) => item.isCorrect) as 0 | 1 | 2 | 3;
    return {
      ...q,
      options: [mixed[0].text, mixed[1].text, mixed[2].text, mixed[3].text],
      correctIndex: newCorrect,
    };
  });
}
