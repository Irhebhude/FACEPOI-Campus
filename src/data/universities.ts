import type { DepartmentRuleRecord, FacultyDirectoryRecord, UniversityRecord } from '../lib/types';
import { buildCanonicalRulePattern, slugifyDirectoryId } from '../lib/verificationEngine';

/**
 * Multi-university registry starting with Ambrose Alli University (AAU), Ekpoma.
 * AAU faculties and departments sourced from official aauekpoma.edu.ng records.
 * NOTE: partnershipStatus is honestly marked 'independent_community' — no official
 * institutional endorsement is claimed without authorization.
 */
export const INITIAL_UNIVERSITIES: UniversityRecord[] = [
  {
    id: 'aau-ekpoma',
    name: 'Ambrose Alli University, Ekpoma',
    shortName: 'AAU',
    country: 'Nigeria',
    region: 'Edo State',
    city: 'Ekpoma',
    domain: 'aauekpoma.edu.ng',
    matricPattern: '^(AAU|F[A-Z]{2})[\\/\\-]?[A-Z]{2,5}[\\/\\-]?(19\\d{2}|20\\d{2}|21\\d{2}|\\d{2})[\\/\\-]?\\d{3,6}$',
    matricExample: 'FMS/BAF/23/87899',
    verificationMode: 'manual_review',
    partnershipStatus: 'independent_community',
    active: true,
    launchCampus: true,
    sourceNote: 'Faculties and departments sourced from aauekpoma.edu.ng official pages and notices. Confirmed reference: FMS/BAF/23/87899. All historical, current, and future admission years are accepted for authorized review; format matches never auto-verify enrollment.',
    facultyDepartments: [
      {
        name: 'Agriculture',
        departments: ['Agricultural Economics and Extension', 'Animal Science', 'Crop Science', 'Soil Science'],
      },
      {
        name: 'Arts',
        departments: [
          'English Language and Literature',
          'History and International Studies',
          'Philosophy',
          'Religious Management and Cultural Studies',
          'Modern Languages',
          'Theatre and Media Arts',
        ],
      },
      {
        name: 'Basic Medical Sciences',
        departments: ['Anatomy', 'Medical Biochemistry', 'Physiology'],
      },
      {
        name: 'Clinical Sciences',
        departments: [
          'Medicine and Surgery (MBBS)',
          'Nursing Science',
          'Pathology',
          'Pharmacology & Therapeutics',
          'Paediatrics',
          'Surgery',
          'Obstetrics and Gynaecology',
          'Community Health',
          'Family Medicine',
          'Anaesthesiology',
          'Internal Medicine',
          'Psychiatry',
          'Radiology',
        ],
      },
      {
        name: 'Education',
        departments: [
          'Business Education',
          'Curriculum and Instruction',
          'Educational Foundations and Management',
          'Guidance and Counselling',
          'Physical and Health Education',
          'Vocational and Technical Education',
        ],
      },
      {
        name: 'Engineering and Technology',
        departments: [
          'Civil Engineering',
          'Electrical and Electronics Engineering',
          'Mechanical Engineering',
          'Computer Engineering',
          'Materials and Production Engineering',
          'Agricultural and Bio-Environmental Engineering',
        ],
      },
      {
        name: 'Environmental Studies',
        departments: [
          'Architecture',
          'Building',
          'Fine and Applied Arts',
          'Geography and Regional Planning',
          'Quantity Surveying',
          'Surveying and Geo-Informatics',
          'Estate Management',
        ],
      },
      {
        name: 'Law',
        departments: [
          'Law',
          'Commercial and Industrial Law',
          'Private and Property Law',
          'Public Law',
          'Jurisprudence and International Law',
        ],
      },
      {
        name: 'Life Sciences',
        departments: ['Biochemistry', 'Botany', 'Microbiology', 'Zoology / Environmental Biology'],
      },
      {
        name: 'Management Sciences',
        departments: ['Accounting', 'Banking and Finance', 'Business Administration', 'Public Administration'],
      },
      {
        name: 'Medical Laboratory Science',
        departments: ['Medical Laboratory Science'],
      },
      {
        name: 'Physical Sciences',
        departments: [
          'Chemistry',
          'Computer Science',
          'Geophysics',
          'Industrial Chemistry',
          'Mathematics',
          'Physics',
          'Statistics',
        ],
      },
      {
        name: 'Social Sciences',
        departments: [
          'Economics',
          'Political Science',
          'Sociology',
          'Mass Communication',
          'Library and Information Science',
          'Psychology',
        ],
      },
    ],
    faculties: [
      'Agriculture',
      'Arts',
      'Basic Medical Sciences',
      'Clinical Sciences',
      'Education',
      'Engineering and Technology',
      'Environmental Studies',
      'Law',
      'Life Sciences',
      'Management Sciences',
      'Medical Laboratory Science',
      'Physical Sciences',
      'Social Sciences',
    ],
  },
  {
    id: 'uniben',
    name: 'University of Benin',
    shortName: 'UNIBEN',
    country: 'Nigeria',
    region: 'Edo State',
    city: 'Benin City',
    domain: 'uniben.edu',
    matricPattern: '^(ENG|PSC|LSC|MED|LAW|SOC|MGT|ART|EDU)\\d{7}$',
    matricExample: 'ENG2104829',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Engineering', 'Physical Sciences', 'Life Sciences', 'Medicine', 'Law', 'Management Sciences', 'Arts', 'Education', 'Social Sciences'],
  },
  {
    id: 'unilag',
    name: 'University of Lagos',
    shortName: 'UNILAG',
    country: 'Nigeria',
    region: 'Lagos State',
    city: 'Akoka, Lagos',
    domain: 'live.unilag.edu.ng',
    matricPattern: '^\\d{9}$',
    matricExample: '210408012',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Engineering', 'Science', 'Law', 'Social Sciences', 'Management Sciences', 'Basic Medical Sciences', 'Clinical Sciences', 'Arts', 'Education'],
  },
  {
    id: 'covenant',
    name: 'Covenant University',
    shortName: 'CU',
    country: 'Nigeria',
    region: 'Ogun State',
    city: 'Ota',
    domain: 'stu.cu.edu.ng',
    matricPattern: '^\\d{2}[A-Z]{2}\\d{6}$',
    matricExample: '22CG031842',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Engineering', 'Science and Technology', 'Management and Social Sciences', 'Leadership and Development Studies'],
  },
  {
    id: 'ug-legon',
    name: 'University of Ghana, Legon',
    shortName: 'UG',
    country: 'Ghana',
    region: 'Greater Accra',
    city: 'Accra',
    domain: 'st.ug.edu.gh',
    matricPattern: '^1\\d{7}$',
    matricExample: '10948271',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Basic and Applied Sciences', 'Health Sciences', 'Humanities', 'Education'],
  },
  {
    id: 'uct',
    name: 'University of Cape Town',
    shortName: 'UCT',
    country: 'South Africa',
    region: 'Western Cape',
    city: 'Cape Town',
    domain: 'myuct.ac.za',
    matricPattern: '^[A-Z]{6}\\d{3}$',
    matricExample: 'IRHPRO001',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Engineering and the Built Environment', 'Commerce', 'Science', 'Law', 'Health Sciences', 'Humanities'],
  },
  {
    id: 'oxford',
    name: 'University of Oxford',
    shortName: 'Oxford',
    country: 'United Kingdom',
    region: 'Oxfordshire',
    city: 'Oxford',
    domain: 'ox.ac.uk',
    matricPattern: '^\\d{7,8}$',
    matricExample: '1284920',
    verificationMode: 'institutional_email',
    partnershipStatus: 'independent_community',
    active: true,
    faculties: ['Mathematical, Physical and Life Sciences', 'Humanities', 'Medical Sciences', 'Social Sciences'],
  },
];

const AAU_OFFICIAL_PORTAL_URL = 'https://aauekpoma.edu.ng';
const AAU_REINSTATEMENT_URL = 'https://aauekpoma.edu.ng/reinstatement-of-studentship/';
const AAU_TRANSFER_2020_URL = 'https://aauekpoma.edu.ng/approved-list-of-students-for-transfer-2020/';
const AAU_LAW_URL = 'https://aauekpoma.edu.ng/faculty-of-law/';
const AAU_ENGINEERING_URL = 'https://aauekpoma.edu.ng/faculty-of-engineering-and-technology/';
const AAU_FACULTIES_URL = 'https://aauekpoma.edu.ng/faculties/';
const AAU_ARTS_URL = 'https://aauekpoma.edu.ng/faculty-of-arts/';
const AAU_EDUCATION_URL = 'https://aauekpoma.edu.ng/faculty-of-education/';
const AAU_LIFE_SCIENCES_URL = 'https://aauekpoma.edu.ng/faculty-of-life-sciences/';
const AAU_PHYSICAL_SCIENCES_URL = 'https://aauekpoma.edu.ng/faculty-of-physical-sciences/';
const AAU_ENV_STUDIES_URL = 'https://aauekpoma.edu.ng/faculty-of-environmental-studies/';
const AAU_ANNUAL_REPORT_URL = 'https://aauekpoma.edu.ng/wp-content/uploads/2021/04/Annual_Report_Final_2018.pdf';
const AAU_REGISTRY_VERIFIED_DATE = '2026-12-20';

interface DocumentedAauPrefixSeed {
  facultyPrefix: string;
  deptCode: string;
  codeStatus: 'confirmed' | 'documented_historical' | 'alternative_historical';
  example: string;
  applicableYears: string;
  sourceUrl: string;
  sourceNote: string;
  serialDigits?: number;
  verifiedBy?: string;
  historicalPatterns?: { label: string; pattern: string; example: string; applicableYears?: string }[];
}

const AAU_FACULTY_PREFIX_SEEDS: Record<string, { prefix: string; status: 'confirmed' | 'documented_historical'; sourceUrl: string; note: string }> = {
  'Management Sciences': {
    prefix: 'FMS',
    status: 'confirmed',
    sourceUrl: AAU_REINSTATEMENT_URL,
    note: 'Confirmed from founder-supplied sample FMS/BAF/23/87899 and official AAU reinstatement notice.',
  },
  'Social Sciences': {
    prefix: 'FSS',
    status: 'documented_historical',
    sourceUrl: AAU_REINSTATEMENT_URL,
    note: 'Documented in official AAU Senate reinstatement notice (FSS prefix for Political Science, Economics, etc.).',
  },
  'Physical Sciences': {
    prefix: 'FPS',
    status: 'documented_historical',
    sourceUrl: AAU_PHYSICAL_SCIENCES_URL,
    note: 'Documented current/historical faculty prefix FPS; legacy Natural Sciences prefix FNS also appears in AAU records.',
  },
  'Life Sciences': {
    prefix: 'FLS',
    status: 'documented_historical',
    sourceUrl: AAU_LIFE_SCIENCES_URL,
    note: 'Documented faculty prefix FLS; legacy Natural Sciences prefix FNS also appears in official AAU reinstatement notices.',
  },
  'Engineering and Technology': {
    prefix: 'FET',
    status: 'documented_historical',
    sourceUrl: AAU_ENGINEERING_URL,
    note: 'Documented historical prefix FET from official AAU transfer (2020), reinstatement, and Faculty of Engineering and Technology records.',
  },
  Agriculture: {
    prefix: 'FAG',
    status: 'documented_historical',
    sourceUrl: AAU_FACULTIES_URL,
    note: 'Documented AAU Faculty of Agriculture prefix across official university fee/academic records.',
  },
  Education: {
    prefix: 'FED',
    status: 'documented_historical',
    sourceUrl: AAU_REINSTATEMENT_URL,
    note: 'Documented historical prefix FED cited in official AAU Senate reinstatement notice.',
  },
  Arts: {
    prefix: 'FAT',
    status: 'documented_historical',
    sourceUrl: AAU_ARTS_URL,
    note: 'Documented AAU Faculty of Arts prefix across publicly indexed AAU records.',
  },
  'Environmental Studies': {
    prefix: 'FES',
    status: 'documented_historical',
    sourceUrl: AAU_ENV_STUDIES_URL,
    note: 'Documented in official AAU Senate reinstatement notice (Building, Architecture).',
  },
  Law: {
    prefix: 'FLW',
    status: 'documented_historical',
    sourceUrl: AAU_LAW_URL,
    note: 'Documented historical prefix FLW for the Faculty of Law in official AAU records.',
  },
  'Basic Medical Sciences': {
    prefix: 'CMS/FBM',
    status: 'documented_historical',
    sourceUrl: AAU_TRANSFER_2020_URL,
    note: 'Documented historical College of Medicine prefix CMS/FBM (Anatomy, Physiology, Nursing, MLS) in official AAU 2020 transfer list.',
  },
  'Clinical Sciences': {
    prefix: 'CMS/FCS',
    status: 'documented_historical',
    sourceUrl: AAU_TRANSFER_2020_URL,
    note: 'Documented historical College of Medicine prefix CMS/FCS for Medicine and Surgery (MBBS); Nursing Science uses CMS/FBM/NSG separately.',
  },
  'Medical Laboratory Science': {
    prefix: 'CMS/FBM',
    status: 'documented_historical',
    sourceUrl: AAU_TRANSFER_2020_URL,
    note: 'Documented historical College of Medicine prefix CMS/FBM/MLS in official AAU 2020 transfer list.',
  },
};

const AAU_DOCUMENTED_DEPT_PREFIXES: Record<string, DocumentedAauPrefixSeed> = {
  // Management Sciences (4)
  'Management Sciences::Banking and Finance': {
    facultyPrefix: 'FMS',
    deptCode: 'BAF',
    codeStatus: 'confirmed',
    example: 'FMS/BAF/23/87899',
    applicableYears: 'All years supported (confirmed reference 2023; earlier cohorts reviewed)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Confirmed current AAU reference format supplied by founder (FMS/BAF/23/87899). Earlier cohorts (e.g., 2011, 2015, 2020) are illustrative structures accepted for authorized review — not proof of official enrollment.',
    serialDigits: 5,
    verifiedBy: 'founder-supplied',
  },
  'Management Sciences::Accounting': {
    facultyPrefix: 'FMS',
    deptCode: 'ACC',
    codeStatus: 'documented_historical',
    example: 'FMS/ACC/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FMS/ACC from official university records. Format match does not verify enrollment.',
  },
  'Management Sciences::Business Administration': {
    facultyPrefix: 'FMS',
    deptCode: 'BUS',
    codeStatus: 'documented_historical',
    example: 'FMS/BUS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_FACULTIES_URL,
    sourceNote: 'Documented historical AAU prefix FMS/BUS from publicly available university records. Format match does not verify enrollment.',
  },
  'Management Sciences::Public Administration': {
    facultyPrefix: 'FMS',
    deptCode: 'PUB',
    codeStatus: 'documented_historical',
    example: 'FMS/PUB/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_FACULTIES_URL,
    sourceNote: 'Documented historical AAU prefix FMS/PUB from publicly available university records. Format match does not verify enrollment.',
  },

  // Social Sciences (4)
  'Social Sciences::Political Science': {
    facultyPrefix: 'FSS',
    deptCode: 'POL',
    codeStatus: 'documented_historical',
    example: 'FSS/POL/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FSS/POL cited in Senate reinstatement records. Format match does not verify enrollment.',
  },
  'Social Sciences::Economics': {
    facultyPrefix: 'FSS',
    deptCode: 'ECO',
    codeStatus: 'documented_historical',
    example: 'FSS/ECO/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FSS/ECO cited in Senate reinstatement records. Format match does not verify enrollment.',
  },
  'Social Sciences::Sociology': {
    facultyPrefix: 'FSS',
    deptCode: 'SOC',
    codeStatus: 'documented_historical',
    example: 'FSS/SOC/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FSS/SOC from publicly available university records. Format match does not verify enrollment.',
  },
  'Social Sciences::Library and Information Science': {
    facultyPrefix: 'FSS',
    deptCode: 'LIS',
    codeStatus: 'documented_historical',
    example: 'FSS/LIS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ANNUAL_REPORT_URL,
    sourceNote: 'Documented historical AAU prefix FSS/LIS from publicly available university records. Format match does not verify enrollment.',
  },

  // Physical Sciences (4)
  'Physical Sciences::Computer Science': {
    facultyPrefix: 'FPS',
    deptCode: 'CSC',
    codeStatus: 'documented_historical',
    example: 'FPS/CSC/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_PHYSICAL_SCIENCES_URL,
    sourceNote: 'Documented historical AAU prefix FPS/CSC (Physical Sciences). Format match does not verify enrollment.',
  },
  'Physical Sciences::Mathematics': {
    facultyPrefix: 'FPS',
    deptCode: 'MTH',
    codeStatus: 'documented_historical',
    example: 'FPS/MTH/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FPS/MTH; legacy FNS/MTH also documented in Senate reinstatement notices.',
    historicalPatterns: [
      {
        label: 'Legacy Natural Sciences (FNS/MTH)',
        pattern: '^FNS\\/MTH\\/(\\d{2}|19\\d{2}|20\\d{2}|21\\d{2})\\/(\\d{3,6})$',
        example: 'FNS/MTH/19/12345',
        applicableYears: 'Pre-restructuring / legacy FNS cohorts',
      },
    ],
  },
  'Physical Sciences::Chemistry': {
    facultyPrefix: 'FNS',
    deptCode: 'CHM',
    codeStatus: 'alternative_historical',
    example: 'FNS/CHM/23/12345',
    applicableYears: 'Legacy Faculty of Natural Sciences & documented cohorts',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Alternative historical prefix FNS/CHM verified on official aauekpoma.edu.ng notices (former Faculty of Natural Sciences).',
  },
  'Physical Sciences::Physics': {
    facultyPrefix: 'FNS',
    deptCode: 'PHY',
    codeStatus: 'alternative_historical',
    example: 'FNS/PHY/23/12345',
    applicableYears: 'Legacy Faculty of Natural Sciences & documented cohorts',
    sourceUrl: AAU_PHYSICAL_SCIENCES_URL,
    sourceNote: 'Alternative historical prefix FNS/PHY (former Faculty of Natural Sciences). Current FPS equivalent awaits Registrar confirmation.',
  },

  // Life Sciences (3)
  'Life Sciences::Biochemistry': {
    facultyPrefix: 'FNS',
    deptCode: 'BCH',
    codeStatus: 'alternative_historical',
    example: 'FNS/BCH/23/12345',
    applicableYears: 'Legacy Faculty of Natural Sciences & reinstatement cohorts',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Alternative historical prefix FNS/BCH documented on aauekpoma.edu.ng reinstatement notices.',
  },
  'Life Sciences::Microbiology': {
    facultyPrefix: 'FLS',
    deptCode: 'MCB',
    codeStatus: 'documented_historical',
    example: 'FLS/MCB/23/12345',
    applicableYears: 'Historical & active cohorts; legacy FNS/MCB also supported',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FLS/MCB; legacy FNS/MCB also cited in Senate reinstatement notices.',
    historicalPatterns: [
      {
        label: 'Legacy Natural Sciences (FNS/MCB)',
        pattern: '^FNS\\/MCB\\/(\\d{2}|19\\d{2}|20\\d{2}|21\\d{2})\\/(\\d{3,6})$',
        example: 'FNS/MCB/19/12345',
        applicableYears: 'Pre-restructuring / legacy FNS cohorts',
      },
    ],
  },
  'Life Sciences::Botany': {
    facultyPrefix: 'FLS',
    deptCode: 'BOT',
    codeStatus: 'documented_historical',
    example: 'FLS/BOT/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FLS/BOT cited directly on aauekpoma.edu.ng reinstatement notices.',
  },

  // Engineering and Technology (4)
  'Engineering and Technology::Civil Engineering': {
    facultyPrefix: 'FET',
    deptCode: 'CIE',
    codeStatus: 'documented_historical',
    example: 'FET/CIE/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix FET/CIE from AAU 2020 transfer list and Faculty of Engineering and Technology page. Format match requires identity verification.',
  },
  'Engineering and Technology::Electrical and Electronics Engineering': {
    facultyPrefix: 'FET',
    deptCode: 'ELE',
    codeStatus: 'documented_historical',
    example: 'FET/ELE/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix FET/ELE from AAU 2020 transfer list and Senate reinstatement notice. Format match requires identity verification.',
  },
  'Engineering and Technology::Mechanical Engineering': {
    facultyPrefix: 'FET',
    deptCode: 'MEE',
    codeStatus: 'documented_historical',
    example: 'FET/MEE/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix FET/MEE from AAU 2020 transfer list and Faculty of Engineering and Technology page. Format match requires identity verification.',
  },
  'Engineering and Technology::Materials and Production Engineering': {
    facultyPrefix: 'FET',
    deptCode: 'MPE',
    codeStatus: 'documented_historical',
    example: 'FET/MPE/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_ENGINEERING_URL,
    sourceNote: 'Documented historical prefix FET/MPE from AAU Faculty of Engineering and Technology and official university records. Format match requires identity verification.',
  },

  // Agriculture (3)
  'Agriculture::Agricultural Economics and Extension': {
    facultyPrefix: 'FAG',
    deptCode: 'EES',
    codeStatus: 'documented_historical',
    example: 'FAG/EES/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_FACULTIES_URL,
    sourceNote: 'Documented historical AAU prefix FAG/EES from publicly available university records. Format match does not verify enrollment.',
  },
  'Agriculture::Animal Science': {
    facultyPrefix: 'FAG',
    deptCode: 'ANS',
    codeStatus: 'documented_historical',
    example: 'FAG/ANS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_FACULTIES_URL,
    sourceNote: 'Documented historical AAU prefix FAG/ANS from publicly available university records. Format match does not verify enrollment.',
  },
  'Agriculture::Crop Science': {
    facultyPrefix: 'FAG',
    deptCode: 'CRS',
    codeStatus: 'documented_historical',
    example: 'FAG/CRS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_FACULTIES_URL,
    sourceNote: 'Documented historical AAU prefix FAG/CRS from publicly available university records. Format match does not verify enrollment.',
  },

  // Education (4)
  'Education::Educational Foundations and Management': {
    facultyPrefix: 'FED',
    deptCode: 'EFM',
    codeStatus: 'documented_historical',
    example: 'FED/EFM/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical prefix FED/EFM cited in official AAU Senate reinstatement notice. Format match requires identity verification.',
  },
  'Education::Guidance and Counselling': {
    facultyPrefix: 'FED',
    deptCode: 'GAC',
    codeStatus: 'documented_historical',
    example: 'FED/GAC/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical prefix FED/GAC cited in official AAU Senate reinstatement notice. Format match requires identity verification.',
  },
  'Education::Curriculum and Instruction': {
    facultyPrefix: 'FED',
    deptCode: 'CAI',
    codeStatus: 'documented_historical',
    example: 'FED/CAI/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical prefix FED/CAI cited in official AAU Senate reinstatement notice. Format match requires identity verification.',
  },
  'Education::Vocational and Technical Education': {
    facultyPrefix: 'FED',
    deptCode: 'VTE',
    codeStatus: 'documented_historical',
    example: 'FED/VTE/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical prefix FED/VTE from official AAU Senate reinstatement and Faculty of Education records. Format match requires identity verification.',
  },

  // Arts (4)
  'Arts::English Language and Literature': {
    facultyPrefix: 'FAT',
    deptCode: 'ENG',
    codeStatus: 'documented_historical',
    example: 'FAT/ENG/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ARTS_URL,
    sourceNote: 'Documented historical AAU prefix FAT/ENG (English) from publicly available Faculty of Arts records.',
  },
  'Arts::History and International Studies': {
    facultyPrefix: 'FAT',
    deptCode: 'HIS',
    codeStatus: 'documented_historical',
    example: 'FAT/HIS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ARTS_URL,
    sourceNote: 'Documented historical AAU prefix FAT/HIS (History) from publicly available Faculty of Arts records.',
  },
  'Arts::Theatre and Media Arts': {
    facultyPrefix: 'FAT',
    deptCode: 'TMA',
    codeStatus: 'documented_historical',
    example: 'FAT/TMA/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ARTS_URL,
    sourceNote: 'Documented historical AAU prefix FAT/TMA from publicly available Faculty of Arts records.',
  },
  'Arts::Religious Management and Cultural Studies': {
    facultyPrefix: 'FAT',
    deptCode: 'RCS',
    codeStatus: 'documented_historical',
    example: 'FAT/RCS/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ARTS_URL,
    sourceNote: 'Documented historical AAU prefix FAT/RCS from publicly available Faculty of Arts records.',
  },

  // Environmental Studies (2)
  'Environmental Studies::Architecture': {
    facultyPrefix: 'FES',
    deptCode: 'ARC',
    codeStatus: 'documented_historical',
    example: 'FES/ARC/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_ENV_STUDIES_URL,
    sourceNote: 'Documented historical AAU prefix FES/ARC from publicly available Environmental Studies records.',
  },
  'Environmental Studies::Building': {
    facultyPrefix: 'FES',
    deptCode: 'BLD',
    codeStatus: 'documented_historical',
    example: 'FES/BLD/23/12345',
    applicableYears: 'Historical & active cohorts (variable 3–6 digit serials)',
    sourceUrl: AAU_REINSTATEMENT_URL,
    sourceNote: 'Documented historical AAU prefix FES/BLD cited in Senate reinstatement notices.',
  },

  // Law (1)
  'Law::Law': {
    facultyPrefix: 'FLW',
    deptCode: 'LAW',
    codeStatus: 'documented_historical',
    example: 'FLW/LAW/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; leading zeros preserved)',
    sourceUrl: AAU_LAW_URL,
    sourceNote: 'Documented historical prefix FLW/LAW from AAU Faculty of Law and official university records. Format match requires identity verification.',
  },

  // College of Medicine (5 distinct multi-part prefixes — each assigned to its own department)
  'Clinical Sciences::Medicine and Surgery (MBBS)': {
    facultyPrefix: 'CMS/FCS',
    deptCode: 'MED',
    codeStatus: 'documented_historical',
    example: 'CMS/FCS/MED/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; multi-part CMS/FCS prefix)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix CMS/FCS/MED from AAU 2020 transfer list and reinstatement notice. Assigned to Medicine and Surgery (MBBS) only — not all CMS departments.',
  },
  'Basic Medical Sciences::Anatomy': {
    facultyPrefix: 'CMS/FBM',
    deptCode: 'ANA',
    codeStatus: 'documented_historical',
    example: 'CMS/FBM/ANA/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; multi-part CMS/FBM prefix)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix CMS/FBM/ANA from AAU 2020 transfer list. Assigned to Anatomy under Basic Medical Sciences — not Clinical Sciences.',
  },
  'Basic Medical Sciences::Physiology': {
    facultyPrefix: 'CMS/FBM',
    deptCode: 'PYS',
    codeStatus: 'documented_historical',
    example: 'CMS/FBM/PYS/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; multi-part CMS/FBM prefix)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix CMS/FBM/PYS from AAU 2020 transfer list. Assigned to Physiology under Basic Medical Sciences; variant CMS/FMB/PHS appears in reinstatement notice.',
    historicalPatterns: [
      {
        label: 'Reinstatement Notice Variant (CMS/FMB/PHS)',
        pattern: '^CMS\\/FMB\\/PHS\\/(\\d{2}|19\\d{2}|20\\d{2}|21\\d{2})\\/(\\d{3,6})$',
        example: 'CMS/FMB/PHS/15/00123',
        applicableYears: 'Documented variant on reinstatement-of-studentship notice',
      },
    ],
  },
  'Medical Laboratory Science::Medical Laboratory Science': {
    facultyPrefix: 'CMS/FBM',
    deptCode: 'MLS',
    codeStatus: 'documented_historical',
    example: 'CMS/FBM/MLS/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; multi-part CMS/FBM prefix)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix CMS/FBM/MLS from AAU 2020 transfer list. Assigned to Medical Laboratory Science — not Clinical Sciences.',
  },
  'Clinical Sciences::Nursing Science': {
    facultyPrefix: 'CMS/FBM',
    deptCode: 'NSG',
    codeStatus: 'documented_historical',
    example: 'CMS/FBM/NSG/23/12345',
    applicableYears: 'Historical & active cohorts (2011, 2015, 2023+; multi-part CMS/FBM prefix)',
    sourceUrl: AAU_TRANSFER_2020_URL,
    sourceNote: 'Documented historical prefix CMS/FBM/NSG from AAU 2020 transfer list. Preserves distinct Nursing Science prefix (CMS/FBM/NSG, not CMS/FCS/MED).',
  },
};

function slugifyFacultyId(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export const INITIAL_AAU_FACULTIES: FacultyDirectoryRecord[] = (() => {
  const aau = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma');
  if (!aau?.facultyDepartments) return [];
  return aau.facultyDepartments.map((fac) => {
    const seed = AAU_FACULTY_PREFIX_SEEDS[fac.name];
    return {
      id: slugifyFacultyId(fac.name),
      universityId: aau.id,
      name: fac.name,
      officialPrefix: seed?.prefix || '',
      prefixStatus: seed?.status || 'unconfirmed',
      sourceNote:
        seed?.note ||
        'Faculty name verified from official aauekpoma.edu.ng records. Official Registrar matriculation prefix awaits confirmation.',
      verificationSourceUrl: seed?.sourceUrl || AAU_OFFICIAL_PORTAL_URL,
      verifiedAt: seed ? AAU_REGISTRY_VERIFIED_DATE : undefined,
      verifiedBy: seed?.status === 'confirmed' ? 'founder-supplied' : seed ? 'public-official-research' : undefined,
      active: true,
    };
  });
})();

export const INITIAL_AAU_DEPARTMENT_RULES: DepartmentRuleRecord[] = (() => {
  const aau = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma');
  if (!aau?.facultyDepartments) return [];
  const rules: DepartmentRuleRecord[] = [];
  for (const fac of aau.facultyDepartments) {
    const facSeed = AAU_FACULTY_PREFIX_SEEDS[fac.name];
    for (const deptName of fac.departments) {
      const key = `${fac.name}::${deptName}`;
      const docSeed = AAU_DOCUMENTED_DEPT_PREFIXES[key];
      if (docSeed) {
        const isConfirmed = docSeed.codeStatus === 'confirmed';
        const serialDigits = docSeed.serialDigits ?? 5;
        const pattern =
          buildCanonicalRulePattern({
            facultyPrefix: docSeed.facultyPrefix,
            deptCode: docSeed.deptCode,
            yearFormats: 'both',
            serialDigits,
            ...(isConfirmed ? {} : { serialDigitsMin: 3, serialDigitsMax: 6 }),
          }) || undefined;
        rules.push({
          id: slugifyDirectoryId(fac.name, deptName),
          universityId: aau.id,
          facultyName: fac.name,
          facultyPrefix: docSeed.facultyPrefix,
          departmentName: deptName,
          deptCode: docSeed.deptCode,
          codeStatus: docSeed.codeStatus,
          hasIndependentCode: true,
          applicableYears: docSeed.applicableYears,
          pattern,
          example: docSeed.example,
          ...(docSeed.historicalPatterns?.length ? { historicalPatterns: docSeed.historicalPatterns } : {}),
          yearFormats: 'both',
          serialDigits,
          sourceNote: docSeed.sourceNote,
          verificationSourceUrl: docSeed.sourceUrl,
          verifiedAt: AAU_REGISTRY_VERIFIED_DATE,
          verifiedBy: docSeed.verifiedBy || 'public-official-research',
          active: true,
        });
      } else {
        rules.push({
          id: slugifyDirectoryId(fac.name, deptName),
          universityId: aau.id,
          facultyName: fac.name,
          facultyPrefix: facSeed?.prefix || '',
          departmentName: deptName,
          deptCode: '',
          codeStatus: 'unconfirmed',
          hasIndependentCode: true,
          yearFormats: 'both',
          serialDigits: 0,
          sourceNote: facSeed
            ? `Faculty prefix ${facSeed.prefix} is documented (${facSeed.sourceUrl}). Department code for ${deptName} still requires official verification — not invented.`
            : 'Faculty and department verified from aauekpoma.edu.ng. Official matriculation prefix and department code pending verification — not invented.',
          verificationSourceUrl: facSeed?.sourceUrl || AAU_OFFICIAL_PORTAL_URL,
          active: true,
        });
      }
    }
  }
  return rules;
})();

