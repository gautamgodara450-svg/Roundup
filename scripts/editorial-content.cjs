/* Original Roundup editorial launch collection. No credentials or fabricated engagement. */
const sources = {
  constitution: 'https://www.sci.gov.in/constitution/',
  constitutionText: 'https://www.mea.gov.in/constitution-of-india.htm',
  parliament: 'https://sansad.in/poi/about',
  parliamentTerms: 'https://sansad.in/ls/about/important-parliamentary-terms',
  rights: 'https://www.un.org/en/about-us/universal-declaration-of-human-rights',
  rightsLaw: 'https://www.un.org/en/about-us/udhr/foundation-of-international-human-rights-law',
  fiscal: 'https://www.imf.org/en/Publications/fandd/issues/Series/Back-to-Basics/Fiscal-Policy',
  monetary: 'https://www.imf.org/en/publications/fandd/issues/series/back-to-basics/monetary-policy',
  inflation: 'https://www.imf.org/en/Publications/fandd/issues/Series/Back-to-Basics/Inflation',
  money: 'https://rbi.org.in/commonman/images/FAME202426022024.pdf',
  voting: 'https://www.eci.gov.in/faq/en/how-to-vote/',
  electoralRoll: 'https://www.eci.gov.in/Documents/Final-ER-FAQ.pdf',
  unitedNations: 'https://www.un.org/en/about-us/main-bodies',
  charter: 'https://www.un.org/ruleoflaw/en/thematic-areas/international-law-courts-tribunals/un-charter-principles',
  trade: 'https://www.wto.org/english/thewto_e/whatis_e/tif_e/fact1_e.htm',
  wto: 'https://www.wto.org/english/theWTO_e/whatis_e/whatis_e.htm',
  paris: 'https://unfccc.int/most-requested/key-aspects-of-the-paris-agreement',
  ndc: 'https://unfccc.int/process-and-meetings/the-paris-agreement/nationally-determined-contributions-ndcs',
  literacy: 'https://www.unesco.org/en/media-information-literacy',
  literacyCurriculum: 'https://www.unesco.org/mil4teachers/sites/default/files/medias/fichiers/2023/10/Modules_1_MIL_CURRICULUM.pdf',
  planets: 'https://science.nasa.gov/solar-system/planets/',
  solar: 'https://science.nasa.gov/solar-system/solar-system-facts/',
  venus: 'https://science.nasa.gov/venus/venus-facts/',
  earth: 'https://science.nasa.gov/earth/facts/',
  atmosphere: 'https://spaceplace.nasa.gov/atmosphere/en/',
  water: 'https://www.usgs.gov/special-topics/water-science-school/water-cycle',
  ocean: 'https://oceanservice.noaa.gov/facts/oceanblue.html',
  mfa: 'https://www.nist.gov/itl/smallbusinesscyber/guidance-topic/multi-factor-authentication',
  passwords: 'https://www.cyber.gc.ca/en/guidance/password-managers-security-itsap30025',
};

const groups = [];
function add(slug, name, category, description, entries) {
  groups.push({
    id: `rq_ed_${slug}`, username: `rq.${slug}`, name, category,
    bio: `A Roundup-run editorial page. ${description}`,
    posts: entries.trim().split(/\n(?=[^|\n]+\|)/).map(line => {
      const [title, text, source] = line.split('|');
      return { title: title.trim(), text: text.trim(), ...(source ? { source: source.trim() } : {}) };
    }),
  });
}

add('civicnotes', 'Civic Notes', 'news-politics', 'Constitution and institutions, explained without party endorsements.', `
The rulebook above the government|India's Constitution binds the legislature, executive and judiciary. Institutions have limits, not blank cheques.|constitution
Three branches, different jobs|Law-making, administration and judging are distinct constitutional functions. One headline rarely explains all three.|constitution
Union, State, Concurrent|Legislative subjects are distributed across three lists. First ask which level of government is responsible.|constitution
Why judicial review matters|Courts can invalidate unconstitutional laws or government action. A popular decision still needs legal authority.|constitution
Federal does not mean separate countries|Union and State institutions share a constitutional framework. Responsibility can differ across policy subjects.|constitution
Rules are laws too|Delegated legislation includes rules and regulations made under statutory authority. Read the rule, not only the announcement.|constitution
One integrated court system|India's courts administer both Union and State laws. Jurisdiction matters when reading legal news.|constitution
What a preamble tells you|A preamble states constitutional ideals. It is a useful starting point, not a substitute for individual provisions.|constitutionText
Rights and responsibilities|The Constitution includes fundamental rights and duties. Knowing the difference makes public debates less confusing.|constitutionText
The local level counts|The Constitution includes provisions for Panchayats and Municipalities. Local governance is not just national politics in miniature.|constitutionText
Schedules are not footnotes|Constitutional schedules contain substantive arrangements. Skipping them can mean missing important details.|constitutionText
Read the article number|A constitutional claim should point to a provision. Save the link before saving the argument.|constitutionText
Amendment is a defined process|Constitutional change follows prescribed procedures. A speech announcing an idea is not the same as an amendment.|constitutionText
`);

add('parliamentbrief', 'Parliament Brief', 'news-politics', 'Bills, debates and parliamentary process in plain language.', `
Parliament is more than one House|India's Parliament comprises the President and two Houses. Lok Sabha alone is not the entire institution.|parliament
Two Houses, two perspectives|Lok Sabha and Rajya Sabha have different constitutional roles. Their work overlaps, but they are not interchangeable.|parliament
Responsibility to Lok Sabha|The Union Council of Ministers is collectively responsible to Lok Sabha. That relationship matters in parliamentary government.|parliament
Constitutional limits still apply|Parliament works within the written Constitution. Parliamentary authority is not unlimited authority.|parliament
Executive meets legislature|Ministers are drawn from Parliament under the parliamentary system. Accountability is part of that institutional connection.|parliament
States have legislatures too|State law-making institutions operate alongside Union institutions. A State Bill is not a parliamentary Bill.|parliament
What is Question Hour?|It is a parliamentary mechanism for questions to ministers. Answers can be more useful than a viral clip.|parliamentTerms
What does adjournment mean?|Adjournment pauses a sitting. It does not automatically mean the House has been dissolved.|parliamentTerms
Quorum is a requirement|A House needs a prescribed minimum attendance to transact business. The legal term is quorum.|parliamentTerms
An amendment to a Bill|A proposed change is not automatically part of the final law. Track what was actually adopted.|parliamentTerms
Motion versus speech|A motion proposes a decision for the House. Not every statement on the floor is a motion.|parliamentTerms
Budget scrutiny has stages|Budget presentation and approval are different steps. Read which parliamentary stage a report is describing.|parliamentTerms
Read the final text|A draft, amendment and enacted law can differ. Headline-checking starts with identifying the document's stage.|parliamentTerms
`);

add('rightsdesk', 'Rights Desk', 'news-politics', 'Nonpartisan human-rights explainers; educational, not legal advice.', `
Dignity comes first|The UDHR starts from equal human dignity. Rights are not rewards for popularity.|rights
Equality before the law|Equal legal protection is a human-rights principle. Status should not decide whose rights matter.|rights
Privacy is a right|The UDHR protects against arbitrary interference with privacy. Personal information deserves care.|rights
Expression and responsibility|Freedom of opinion and expression appears in the UDHR. Read the full framework, including its limitations clause.|rights
Education belongs in the conversation|The UDHR recognises a right to education. Access is a rights question, not merely a ranking.|rights
Peaceful association|The UDHR recognises peaceful assembly and association. Voluntary participation matters.|rights
An effective remedy|The UDHR calls for effective remedies for rights violations. Recognition without recourse is an incomplete story.|rights
Fair hearing|Independent, impartial hearings are part of the UDHR. Allegation and judgment are different stages.|rights
Presumption of innocence|The UDHR recognises this protection in criminal proceedings. An accusation is not a conviction.|rights
Conscience and belief|Freedom of thought, conscience and religion belongs in the rights framework. It includes individual choice.|rights
Declaration versus treaty|The UDHR helped shape later human-rights treaties. Different instruments have different legal roles.|rightsLaw
Rights across borders|The UDHR is an international reference point. Domestic remedies still depend on applicable law.|rightsLaw
Read beyond one quotation|Human-rights instruments work as a framework. A cropped sentence rarely captures the whole balance.|rightsLaw
`);

add('policyprimer', 'Policy Primer', 'news-politics', 'Public-policy concepts with source links, not party campaigning.', `
Fiscal policy in one line|Government spending and taxation influence the economy. That combination is called fiscal policy.|fiscal
Spending is not one category|Infrastructure and transfers work through different channels. A headline total hides the composition.|fiscal
Timing changes the effect|A measure's timing affects its impact. Announcing a project and delivering it are different milestones.|fiscal
What is fiscal space?|It concerns room to finance policy at reasonable cost. The same promise can have different constraints across countries.|fiscal
Automatic stabilizers|Some tax and spending changes happen with the economic cycle. They do not always require a new package.|fiscal
Why implementation matters|Designing and reversing stimulus can be difficult. Delivery details deserve their own headline.|fiscal
Short term, long term|Fiscal policy can address downturns and longer-term development. Those goals require different yardsticks.|fiscal
Monetary is not fiscal|Central-bank policy and government budgets are different tools. Mixing them up makes economic news harder to read.|monetary
The interest-rate channel|Policy rates can affect borrowing and spending. Effects work through the economy, not by instant magic.|monetary
Expectations matter too|Monetary policy also influences expectations. What people anticipate can affect decisions today.|monetary
No instant switch|Monetary-policy effects arrive with lags. One day's price movement is not a complete policy evaluation.|monetary
Different economic conditions|Policy choices depend on inflation and output conditions. A tool is not automatically right in every situation.|monetary
Look for the transmission path|Ask how a policy reaches households or businesses. The mechanism is often more informative than the slogan.|monetary
`);

add('economynotes', 'Economy Notes', 'news-politics', 'Economic headlines decoded. General education, not investment advice.', `
Inflation is a rate|Inflation measures price increases over time. A lower rate need not mean prices have fallen.|inflation
Disinflation is not deflation|Slower price growth and falling prices are different. Similar words, very different meaning.|inflation
A basket, not your exact basket|Consumer-price measures use weighted baskets. Your household's experience can differ from the aggregate.|inflation
Nominal versus real|Inflation affects purchasing power. A larger money amount does not automatically buy more.|inflation
Supply can push prices up|Production or supply disruptions can raise costs. Not every price increase has the same cause.|inflation
Demand can push prices up|Spending pressure can also raise prices. Diagnosing the cause matters before judging a response.|inflation
The comparison period matters|Inflation compares prices across dates. Always read the period beside the number.|inflation
Interest is not free money|Deposits can earn interest; borrowing can cost interest. Compare terms rather than only the headline rate.|money
Compounding needs time|Compound interest builds on accumulated interest. Both the rate and time horizon matter.|money
Risk and return belong together|Financial choices involve risk-return trade-offs. A high promised return deserves careful questions.|money
Diversification is a concept|Spreading exposure can reduce concentration risk. It is not a guarantee against every loss.|money
Budget before the purchase|Money management includes planning expenses and goals. A small written plan can beat a vague intention.|money
Know the product|Financial literacy includes understanding a product before choosing it. Popularity is not the same as suitability.|money
`);

add('electionbasics', 'Election Basics', 'news-politics', 'Official-source voter information. No candidate or party endorsements.', `
Check the electoral roll|Check registration through official ECI services. Having an identity card alone is not a registration check.|voting
Find your polling station|Use official electoral-search tools for booth information. Forwarded location messages are not authoritative.|voting
Read the polling instructions|ECI publishes the steps for casting a vote. Review the current official guidance before polling day.|voting
Keep voting private|Vote choice is personal. Use the official voting procedure, not social-media challenges about your ballot.|voting
Identification requirements|Accepted identification is set out in official instructions. Check the applicable election guidance rather than guessing.|voting
Accessibility information|Check official voter services for available assistance. Requirements and arrangements should be confirmed before the visit.|voting
New registration has a form|Form 6 is used for new voter registration. Check eligibility and supporting-document instructions on ECI's official portal.|electoralRoll
Correcting your details|Form 8 supports electoral-roll corrections and specified updates. Use the official instructions for your case.|electoralRoll
Changing address properly|Moving does not automatically update electoral records. Follow the applicable official update process.|electoralRoll
An application is not approval|Registration involves verification. Check the resulting roll entry instead of assuming submission completes everything.|electoralRoll
Roll revision is a process|Electoral rolls are updated through prescribed processes. Check current schedules directly with ECI.|electoralRoll
Beware unofficial voter links|Use ECI's official services for registration information. Do not submit identity documents to random forwarded forms.|electoralRoll
`);

add('worldlens', 'World Lens', 'news-politics', 'International institutions and diplomacy, without sensational headlines.', `
The UN has six main organs|General Assembly and Security Council are different bodies. A report should identify which one acted.|unitedNations
The General Assembly|All UN Member States are represented there. Representation does not make every Assembly action identical in effect.|unitedNations
The Security Council|Its primary responsibility concerns international peace and security. Do not confuse its role with the General Assembly.|unitedNations
What does ECOSOC do?|The Economic and Social Council addresses economic and social coordination. The acronym is an institution, not a policy.|unitedNations
The International Court of Justice|The ICJ is a principal UN organ. Its role differs from that of other international courts.|unitedNations
The Secretariat|It carries out the UN's day-to-day work. Administration and member-state decisions are different functions.|unitedNations
Sovereign equality|The UN Charter rests on sovereign equality of members. Institutional powers still differ across UN organs.|charter
Peaceful dispute settlement|The Charter calls for peaceful settlement of international disputes. Diplomacy is part of the legal framework.|charter
Territorial integrity|Respect for territorial integrity is a Charter principle. Read legal claims alongside the relevant text.|charter
Cooperation is a purpose|International cooperation on shared problems is part of the UN framework. One institution cannot solve every problem alone.|charter
Human rights in the Charter|Respect for human rights is among the Charter's principles and purposes. Institutional mandates shape how it is pursued.|charter
What exactly was adopted?|A statement, resolution and treaty are not interchangeable. Identify the instrument before interpreting a diplomatic headline.|charter
`);

add('tradenotes', 'Trade Notes', 'news-politics', 'Trade rules and global commerce explained, without stock tips.', `
Trade rules are negotiated|The WTO is built around negotiated agreements. A trade headline usually sits inside a larger rulebook.|trade
More than lower tariffs|WTO rules also address other trade barriers. Tariffs alone do not explain every trade dispute.|trade
Goods and services differ|Trade agreements cover goods and services through different frameworks. Check what the announcement actually covers.|trade
Dispute settlement has a role|The WTO provides a framework for settling trade disputes. A complaint is not automatically a final ruling.|trade
Predictability matters|Published commitments help make trade conditions more predictable. Businesses plan around rules as well as prices.|trade
Trade is not barrier-free by default|WTO rules allow some restrictions under conditions. Read the relevant exception before making a blanket claim.|trade
Negotiations take more than headlines|The WTO is a forum for trade negotiations. An announced discussion is not a completed agreement.|wto
Member-driven institution|WTO members shape its agreements and decisions. It is not a government replacing national governments.|wto
Jobs and living standards|The WTO's stated goals include better living standards. Evaluating outcomes requires evidence, not just the goal statement.|wto
Agreements need implementation|A negotiated commitment and its domestic implementation are different steps. Follow both parts of the story.|wto
Rules and outcomes are different|A trade rule describes obligations. Who benefits in practice is a separate empirical question.|wto
Read the product scope|A tariff headline may concern particular products, not all imports. The covered list matters.|wto
`);

add('climatepolicy', 'Climate Policy Notes', 'news-politics', 'Climate agreements and public policy, with primary-source references.', `
Mitigation and adaptation|Cutting emissions and coping with impacts are different tasks. Climate policy needs both vocabulary sets.|paris
A temperature goal|The Paris Agreement sets a shared temperature framework. Country actions still need scrutiny on their own terms.|paris
Adaptation has a goal too|The Agreement recognises resilience and reduced vulnerability. Climate policy is not only about emissions charts.|paris
Transparency matters|Reporting and review help track climate action. A promise without a measurement framework is harder to evaluate.|paris
Cooperation with accounting|Paris provides for voluntary cooperation with accounting principles. Do not count the same emissions reduction twice.|paris
Climate finance is part of the framework|Finance supports climate action and implementation. A pledged amount is not automatically a disbursed amount.|paris
What is an NDC?|A nationally determined contribution sets out a country's climate action. Country plans are not all identical.|ndc
The five-year cycle|Countries submit successive NDCs on a five-year cycle. Read which submission a report refers to.|ndc
Progression over time|The Paris framework expects successive NDCs to progress. Compare scope as well as headline targets.|ndc
Read the baseline|A climate target needs a reference point. Percentage cuts mean little without knowing what is being compared.|ndc
Targets versus delivery|An NDC records planned action. Implementation and measured outcomes require separate checking.|ndc
Find the original document|NDCs are publicly registered. A summary should link back to the country's actual submission.|ndc
`);

add('newssense', 'News Sense', 'news-politics', 'News-reading habits and source checks. No invented breaking news.', `
Date before debate|Before sharing a screenshot, locate the original date. An old story can look new after its context is removed.|literacy
Find the original source|Follow a claim back to its document, recording or first-hand evidence. Repetition is not independent confirmation.|literacy
Headline versus article|Read beyond the headline. The body may contain caveats that the preview leaves out.|literacy
Claim, evidence, interpretation|Try three separate boxes for these. If all three blur together, pause before hitting share.|literacy
A cropped video is a clue|Look for the longer recording and its date. A short clip may omit what happened immediately before it.|literacy
Numbers need denominators|Ten out of what total? Ask that question before comparing percentages in two headlines.|literacy
Check who is speaking|A source can be first-hand, expert or merely repeating somebody else. Those are different kinds of evidence.|literacyCurriculum
Opinion is not reporting|An opinion can be worth reading without being a factual news report. The format should be clear.|literacyCurriculum
Uncertainty is information|Words like estimated and preliminary matter. Removing them can turn a careful report into an inaccurate claim.|literacyCurriculum
Corrections deserve attention|When a source corrects a fact, update the claim you shared too. Accuracy is a continuing process.|literacyCurriculum
Image captions need context|Check where and when an image was made. A real image can still be attached to the wrong event.|literacyCurriculum
You can wait before sharing|There is no prize for forwarding an unverified claim first. A useful habit: save, check, then decide.|literacyCurriculum
`);

add('orbitnotes', 'Orbit Notes', 'facts', 'Space facts from primary sources, with original visual cards.', `
Eight planets|Our solar system has eight recognised planets. Pluto is classified as a dwarf planet.|planets
Venus takes its time|Venus rotates once in about 243 Earth days, longer than its roughly 225-day year.|venus
The Sun is a star|The solar system is organised around our star, the Sun. Planets do not make their own sunlight.|solar
Rocky neighbours|Mercury, Venus, Earth and Mars are the inner terrestrial planets. Their surfaces are not all alike.|planets
Giants beyond Mars|Jupiter and Saturn are gas giants; Uranus and Neptune are ice giants. Same neighbourhood, different categories.|planets
More than planets|Asteroids, comets, moons and dwarf planets also belong to the solar system. Planets are only part of the inventory.|solar
Pluto still matters|Dwarf-planet status did not make Pluto disappear. Classification describes properties, not how interesting a world is.|planets
Venus is not a cool neighbour|Venus has an intensely hot surface and a thick atmosphere. Bright in the sky does not mean welcoming on the ground.|venus
Moon is not a planet|Earth's Moon is a natural satellite. Orbiting a planet is different from orbiting the Sun as a planet.|solar
The asteroid belt|Many asteroids orbit between Mars and Jupiter. It is not a solid wall of touching rocks.|solar
Worlds around worlds|Moons orbit planets and other bodies. The solar system has more companions than the familiar eight planets.|solar
Opposite rotation on Venus|Venus rotates in the opposite direction to most planets. The solar system has some wonderfully unusual neighbours.|venus
One solar system, many questions|NASA studies worlds to understand their origins and habitability. Knowing what we do not know is part of science.|solar
`);

add('earthinbrief', 'Earth in Brief', 'facts', 'Our planet explained with source-linked, original cards.', `
Tilt makes seasons|Earth's axial tilt drives the yearly seasons. Distance from the Sun is not the main explanation.|earth
An atmosphere around us|Earth's atmosphere is a mixture of gases, not an empty shell. It shapes weather and protects the surface.|atmosphere
A mostly ocean planet|About 71 percent of Earth's surface is covered by ocean. The blue part of the map is doing a lot of work.|earth
Rotation and revolution|Earth spins on its axis and orbits the Sun. A day and a year measure different motions.|earth
Weather is not the whole climate|Weather varies over shorter periods; climate describes longer-term patterns. One afternoon cannot tell the full story.|earth
Gravity holds the atmosphere|Our atmosphere remains around Earth because of gravity. It gradually thins with altitude rather than ending at a hard wall.|atmosphere
Different atmospheric layers|Earth's atmosphere has layers with different characteristics. The sky is not the same all the way up.|atmosphere
Clouds and weather|Most familiar weather happens in the lowest atmospheric layer. Looking up is a small lesson in planetary science.|atmosphere
Oceans are connected|Earth's oceans form an interconnected system. Coastlines divide maps more neatly than they divide water.|earth
Our natural satellite|Earth has one natural moon. It is part of our planet's larger story, not a light source of its own.|earth
Air is not just oxygen|Nitrogen makes up most dry air near Earth's surface. Oxygen is essential to us, but it is not the majority.|atmosphere
Earth is a rocky planet|Earth belongs to the terrestrial planets. A solid surface distinguishes it from the giant planets farther out.|earth
Atmosphere is a shield|The atmosphere helps protect Earth from harmful solar radiation. Protection varies with wavelength and atmospheric processes.|atmosphere
`);

add('waterworks', 'Water Works', 'facts', 'Small science explainers about water, with original graphics.', `
The cycle has no starting line|Water continually moves between stores and processes. A cycle diagram can begin at many different places.|water
Evaporation is a change|Liquid water becomes water vapour during evaporation. Disappearing from a puddle does not mean disappearing from Earth.|water
Condensation reverses it|Water vapour can condense into liquid droplets. That cold glass is giving you a tiny demonstration.|water
Water can go underground|Infiltration moves water into the ground. Rain does not all become surface runoff.|water
Gravity keeps water moving|Gravity drives downhill flow and falling precipitation. The water cycle is powered by more than sunshine.|water
Plants join the cycle|Plants release water vapour through transpiration. Leaves are part of the water story too.|water
Snow stores water|Ice and snow can hold water before melting. Storage and movement both belong in the cycle.|water
Rivers connect places|Runoff can travel through rivers towards larger water bodies. Upstream and downstream are connected.|water
Groundwater moves too|Underground water is not necessarily still. It can move through permeable materials and reach springs or rivers.|water
Reservoirs change storage|Dams and reservoirs alter how water is stored and released. Human activity changes the cycle's pathways.|water
Why does ocean water look blue?|Water absorbs red wavelengths more strongly. Ocean colour also changes with particles and other material in the water.|ocean
Not every sea looks identical|Particles and living material affect ocean colour. A green or brown coast is not explained by depth alone.|ocean
Blue is not just a reflection|The ocean's colour is not only reflected sky. Water's interaction with light matters.|ocean
`);

add('digitalhabits', 'Digital Habits', 'facts', 'Practical digital-safety education. No fearmongering.', `
Two passwords are not two factors|MFA combines different kinds of evidence, such as a password and a physical authenticator.|mfa
More than one security layer|MFA adds a layer beyond a password. A stolen password alone should not be enough.|mfa
Unique passwords matter|Reusing one password links the risk across accounts. A password manager can help maintain different credentials.|passwords
The vault needs protection too|A password manager holds valuable information. Protect its access carefully and enable MFA where available.|passwords
Check unexpected prompts|An unsolicited authentication request deserves caution. Do not approve a sign-in you did not initiate.|mfa
Password managers have trade-offs|Convenience does not remove security risks. Evaluate the product and its recovery arrangements.|passwords
Something you have|An authenticator can represent possession rather than knowledge. That is why a second factor differs from another password.|mfa
Browser or standalone?|Password managers can be browser-based or standalone. Understand the model before trusting it with your accounts.|passwords
Keep software current|Security maintenance includes updating the software that stores credentials. The tool also needs care.|passwords
Recovery is part of security|Keep account-recovery options secure. Losing access should not require sharing your password with a stranger.|passwords
Never send your password in chat|A support conversation is not a place to hand over your credentials. Treat requests for secrets with caution.|passwords
Security is not one switch|MFA helps, but safe sign-in habits still matter. No single feature removes every risk.|mfa
`);

add('clearthinking', 'Clear Thinking', 'facts', 'Original explainers and thinking exercises, not recycled quote cards.', `
Average can hide the range|A mean is one summary, not a full distribution. Ask how spread out the values are.
Median means middle|In an ordered dataset, the median marks the middle. One extreme value affects the mean more directly.
Percent versus percentage points|A rate moving from 10% to 15% rises five percentage points, not five percent.
Small samples need care|A tiny sample can produce unstable estimates. Ask how the data was collected before generalising.
Same chart, different axis|Changing an axis can change the visual impression. Read labels before judging the slope.
Correlation is a starting point|Two things moving together does not establish the cause. Look for other possible explanations.
The missing comparison|A claim that something improved needs a comparison. Compared with when, what or whom?
Absolute and relative risk|A relative change needs its starting level to make sense. Ask for both numbers.
One example is not a pattern|A memorable anecdote can raise a question. It does not automatically answer a population-wide question.
Missing data matters|The records you did not observe can change the picture. Ask who or what was left out.
Round numbers are still estimates|A clean-looking number can hide uncertainty. Read the method and margin, not only the typography.
Try the opposite explanation|Before settling on a conclusion, ask what other evidence could explain the same observation.
`);

add('scrollbreak', 'Scroll Break', 'memes', 'Original everyday humour from Roundup. No borrowed meme screenshots.', `
Five-minute break|Me: bas five minute scroll.\nPhone: kal milte hain.
Battery priorities|Battery 2%.\nStill choosing the perfect song for the charger walk.
The final episode|One last episode is not a number.\nIt is a negotiation.
Screenshot university|My screenshots folder has more pending lessons than my actual notebook.
Low storage, high ambition|Phone: storage full.\nMe: one more blurry photo cannot hurt.
Typing a masterpiece|Wrote a paragraph.\nSent: haan.
Weekend loading|Friday evening: unlimited plans.\nSaturday morning: blanket has other ideas.
The charger migration|Bought three charging cables.\nCurrently using the one held together by hope.
Alarm diplomacy|First alarm: a suggestion.\nFifth alarm: international negotiations.
Group-chat silence|Everyone online.\nQuestion: who is booking?\nSuddenly, a desert.
The reply draft|Mentally replied three hours ago.\nPhysically forgot the send button existed.
One quick search|Searched one word.\nNow reading why shoelaces have tips.
Perfect timing|Internet fast all day.\nImportant upload: let us reflect on life.
`);

add('deskcomedy', 'Desk Comedy', 'memes', 'Original work and study jokes. Entirely too familiar.', `
Meeting math|A 15-minute meeting with 20 minutes of introduction.\nEfficiency has left the chat.
Deadline personality|Before deadline: research.\nNear deadline: character development.
Organised chaos|Made a to-do list.\nFirst task: find yesterday's to-do list.
Camera off energy|Professional from the shoulders up.\nLaundry situation classified.
One small change|Client: just one small change.\nCalendar: that is adorable.
Tab management|Twenty-seven browser tabs.\nOne of them knows why I opened the browser.
Study preparation|Desk cleaned. Pens aligned. Playlist ready.\nStudying postponed due to excellent preparation.
The attachment|Sent the email.\nRemembered the attachment with exceptional speed: immediately after.
Quick question|Nothing is longer than a message beginning with quick question.
Presentation confidence|Practised ten times.\nForgot my own name on slide one.
Break reminder|Laptop reminds me to stand.\nI click dismiss with perfect posture in my imagination.
Productivity app|Installed a productivity app.\nSpent an hour choosing its theme.
Office forecast|Today's forecast: scattered notifications with a strong chance of another meeting.
`);

add('gharwalelog', 'Ghar Wale Log', 'memes', 'Original family and food humour. Light-hearted, not personal.', `
Fridge inspection|Fridge khola. Kuch naya nahi.\nDo minute baad: maybe plot twist aaya ho.
Guest mode|Ghar pe guests: best plates.\nNormal day: favourite chipped cup, emotionally attached.
Remote investigation|TV remote missing.\nEntire family becomes a detective agency.
Chai timing|Chai banne tak ka patience unlimited.\nChai thandi hone tak ka patience zero.
The dabba mystery|Ice-cream box in freezer.\nInside: life lessons and frozen peas.
Doorbell cardio|Whole house silent.\nDoorbell rings.\nEveryone discovers an urgent task elsewhere.
Shopping list|Went for bread.\nReturned with everything except the plot's main character.
Kitchen expertise|Me: namak thoda kam hai.\nAlso me: cannot locate the salt.
Sofa gravity|Sat down for two minutes.\nSofa activated permanent residency.
Dinner plans|What to eat?\nAnything.\nSuggestion made.\nNot that anything.
Water-bottle journey|Filled a bottle to stay hydrated.\nBottle travelled everywhere. Water remained ambitious.
The last snack|Who finished the snacks?\nA family mystery with absolutely no witnesses.
`);

add('tinychaos', 'Tiny Chaos', 'memes', 'Original internet-life jokes. Small problems, dramatic reactions.', `
Password poetry|Must contain a number, symbol, capital letter and a chapter of your autobiography.
Update timing|Update available all week.\nDevice decides now means the exact moment you need it.
Front camera surprise|Opened camera accidentally.\nReceived an unsolicited performance review.
The loading circle|Watched a loading circle long enough to develop a personal relationship.
Autocorrect career|Autocorrect has strong opinions about sentences I have never intended to write.
Bluetooth loyalty|Phone connects instantly.\nTo the speaker in the other room.
Silent mode plot|Put phone on silent.\nLost phone.\nA self-produced thriller.
The wrong chat|Nothing improves reading accuracy like noticing the group name after pressing send.
Delivery tracker|Package one kilometre away.\nMe at the window: logistics department.
Wi-Fi psychology|Moved router two centimetres.\nNow expecting a scientific breakthrough.
Photo selection|Took 40 photos.\nKept the first one after an extensive committee meeting with myself.
Screen-time report|Phone sends weekly screen-time report.\nI would like to unsubscribe from personal attacks.
`);

add('smallgoodthings', 'Small Good Things', 'mixed', 'Original conversation starters and small creative prompts from Roundup.', `
Your best tiny invention|What ordinary object do you think deserves more appreciation? My nomination: the zip on a jacket pocket.
A useful thing you learnt late|Tell us one harmless everyday trick you wish someone had taught you earlier. Keep it practical, not perfect.
Recommend one sentence|Describe a book you enjoyed in one sentence without revealing its ending. Give the title so someone can find it.
The two-song challenge|Pick two songs: one for a slow morning, one for walking home. No need to defend your choices.
Design a kinder notification|If your phone could send one genuinely useful reminder, what would it say? Mine: you can reply after lunch.
An underrated skill|Which everyday skill looks easy until you try it? Wrapping a gift neatly has defeated many confident people.
A question for your future self|Write one question you would like to answer a year from now. It can be small; small questions count.
One thing worth repairing|What is something you repaired instead of replacing? Sometimes the interesting part is what the fix taught you.
Make a tiny playlist|Name a playlist for doing one very specific task. Example: Looking For The Keys I Just Had.
Teach us a word|Share a favourite word from a language you know, its meaning and how you would use it in conversation.
Your no-spend comfort ritual|What is one simple thing that helps you switch off? A familiar song and a quiet five minutes both qualify.
Start a friendly debate|Which is the superior snack shape: triangle, ring or stick? Arguments may be passionate; please keep the snacks unharmed.
`);

const expected = { 'news-politics': 125, facts: 63, memes: 50, mixed: 12 };
function validate() {
  const counts = {};
  const titles = new Set();
  for (const group of groups) {
    if (group.bio.length > 150) throw new Error(`Bio too long: ${group.username}`);
    if (group.posts.length < 10 || group.posts.length > 20) throw new Error(`Unexpected account count: ${group.username}`);
    for (const post of group.posts) {
      if (!post.title || post.title.length > 50 || !post.text) throw new Error(`Invalid post: ${post.title}`);
      if (titles.has(post.title)) throw new Error(`Duplicate title: ${post.title}`);
      titles.add(post.title);
      if (post.source && !sources[post.source]) throw new Error(`Unknown source: ${post.source}`);
      if (group.category === 'news-politics' && !post.source) throw new Error(`Unsourced politics: ${post.title}`);
      counts[group.category] = (counts[group.category] || 0) + 1;
    }
  }
  if (groups.length !== 20 || Object.keys(expected).some(key => counts[key] !== expected[key])) {
    throw new Error(`Invalid mix: ${JSON.stringify(counts)}`);
  }
  return { accounts: groups.length, posts: titles.size, counts };
}

module.exports = { groups, sources, validate };
if (require.main === module) console.log(JSON.stringify(validate(), null, 2));
