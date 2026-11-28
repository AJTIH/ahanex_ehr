// Well-known Indian education and registration reference data, to be ADDED to the HR masters where missing. Written from general knowledge, not from
// an official register: every row goes through a review file (indian-masters.review.csv) before anything is loaded. A name that already exists
// (compared by dedupeKey: case, spacing and punctuation ignored) is never added twice. Course parents are the education levels as named in CHAMS.

export const COURSES_BY_LEVEL = {
  "10th": ["SSLC (10th Standard)"],
  "BSc Nursing": ["B.Sc Nursing", "Post Basic B.Sc Nursing"],
  "Graduation/Diploma": [
    "BUMS (Unani Medicine)", "BNYS (Naturopathy & Yogic Sciences)", "BVSc & AH (Veterinary Science)", "B.Optom (Optometry)", "B.Arch", "B.Des", "BFA", "BJMC (Journalism & Mass Communication)",
    "Bachelor of Hospital Administration", "B.Voc", "B.P.Ed (Physical Education)", "B.Sc Radiology & Imaging Technology", "B.Sc Operation Theatre Technology", "B.Sc Optometry",
    "B.Sc Cardiac Care Technology", "B.Sc Cardiovascular Technology", "B.Sc Dialysis Technology", "B.Sc Anaesthesia Technology", "B.Sc Emergency Medicine Technology", "B.Sc Respiratory Therapy",
    "B.Sc Perfusion Technology", "B.Sc Nutrition & Dietetics", "B.Sc Physician Assistant", "B.Sc Psychology", "B.Sc Microbiology", "B.Sc Biochemistry",
    "B.Sc Biotechnology", "B.Sc Chemistry", "B.Sc Physics", "B.Sc Mathematics", "B.Sc Statistics", "B.Sc Zoology", "B.Sc Botany", "B.Sc Computer Science", "B.Sc Food Technology",
    "Diploma in Radiological Technology", "Diploma in Operation Theatre Technology", "Diploma in Dialysis Technology", "Diploma in Optometry",
    "Diploma in Anaesthesia Technology", "Diploma in Cardiac Care Technology", "Diploma in Ophthalmic Assistance", "Diploma in Physiotherapy", "Diploma in Engineering (Polytechnic)",
    "Diploma in Hotel Management",
  ],
  "Masters/Post-Graduation": [
    "MD (Doctor of Medicine)", "MS (Master of Surgery)", "M.Sc Nursing", "M.Pharm", "M.Sc Medical Laboratory Technology", "MPH (Master of Public Health)", "M.Sc Medical Anatomy", "M.Sc Medical Physiology",
    "M.Sc Medical Biochemistry", "M.Sc Medical Microbiology", "M.Sc Psychology", "M.Sc Clinical Psychology", "M.Optom", "M.Sc Radiology & Imaging Technology", "M.Sc Nutrition & Dietetics",
    "M.Sc Biotechnology", "M.Sc Microbiology", "M.Sc Biochemistry", "M.Sc Statistics", "M.Sc Computer Science", "MBA Hospital & Health Care Administration", "MD (Ayurveda)", "MS (Ayurveda)",
    "MD (Homoeopathy)", "MD (Unani)", "DrNB (Doctorate of National Board)", "FNB (Fellowship of National Board)", "MRCP", "MRCS", "MRCOG", "MRCPCH", "FRCS", "FRCA", "FRCR",
    "DA (Diploma in Anaesthesia)", "DCH (Diploma in Child Health)", "DGO (Diploma in Gynaecology & Obstetrics)", "DLO (Diploma in Laryngology & Otology)", "D.Ortho (Diploma in Orthopaedics)",
    "DMRD (Diploma in Medical Radio-Diagnosis)", "DPM (Diploma in Psychological Medicine)", "DTCD (Diploma in Tuberculosis & Chest Diseases)", "DPH (Diploma in Public Health)",
    "PG Diploma in Hospital Administration", "PG Diploma in Clinical Research", "PG Diploma in Emergency Medicine",
  ],
  "Doctorate/PhD": ["D.Sc", "D.Litt"],
  "Training Courses": [
    "Emergency Medical Technician (EMT)", "Phlebotomy Technician", "Dialysis Technician Course", "Hospital Housekeeping Training", "Patient Care Assistant (Home Health Aide)", "First Aid Training",
    "Fire & Safety Training", "Tally ERP", "Medical Records Technician Training", "Operation Theatre Technician Course", "Dental Assistant Course", "Pharmacy Assistant Course",
  ],
  Certification: [
    "Advanced Cardiac Life Support (ACLS)", "Basic Cardiac Life Support (BCLS)", "Paediatric Advanced Life Support (PALS)", "Advanced Trauma Life Support (ATLS)", "Neonatal Resuscitation Program (NRP)",
    "Fellowship in Critical Care Nursing", "Certificate in Emergency Nursing", "Certificate in Diabetes Education", "Certified Lactation Consultant", "NABH Orientation Training",
    "Biomedical Waste Management Training", "Hospital Infection Prevention Training", "Certified Professional Coder (CPC)", "Six Sigma Certification",
  ],
};

export const SPECIALIZATIONS = [
  // Medicine and surgery
  "General Medicine", "General Surgery", "Paediatrics", "Obstetrics & Gynaecology", "Orthopaedics", "Ophthalmology", "Otorhinolaryngology (ENT)", "Dermatology, Venereology & Leprosy",
  "Psychiatry", "Radiodiagnosis", "Radiotherapy", "Pathology", "Microbiology", "Biochemistry", "Physiology", "Pharmacology", "Forensic Medicine", "Community Medicine", "Emergency Medicine",
  "Family Medicine", "Geriatric Medicine", "Respiratory Medicine (Pulmonology)", "Neurology", "Nephrology", "Gastroenterology", "Endocrinology", "Rheumatology", "Medical Oncology",
  "Surgical Oncology", "Clinical Haematology", "Neurosurgery", "Plastic & Reconstructive Surgery", "Paediatric Surgery", "Urology", "Cardiothoracic & Vascular Surgery", "Vascular Surgery",
  "Neonatology", "Paediatric Cardiology", "Critical Care Medicine", "Pain Medicine", "Transfusion Medicine", "Nuclear Medicine", "Sports Medicine", "Physical Medicine & Rehabilitation",
  "Infectious Diseases", "Clinical Pharmacology", "Hospital Administration", "Public Health", "Interventional Radiology", "Reproductive Medicine", "Hepatology", "Medical Genetics",
  // Dentistry
  "Oral & Maxillofacial Surgery", "Orthodontics & Dentofacial Orthopaedics", "Periodontology", "Prosthodontics", "Conservative Dentistry & Endodontics", "Paedodontics & Preventive Dentistry",
  "Oral Medicine & Radiology", "Oral Pathology & Microbiology", "Public Health Dentistry",
  // Nursing
  "Medical Surgical Nursing", "Obstetrics & Gynaecological Nursing", "Child Health (Paediatric) Nursing", "Mental Health (Psychiatric) Nursing", "Community Health Nursing", "Critical Care Nursing",
  "Neuroscience Nursing", "Oncology Nursing", "Cardiothoracic Nursing", "Nephrology Nursing", "Emergency & Disaster Nursing", "Nursing Education", "Nursing Administration",
  // AYUSH
  "Kayachikitsa", "Panchakarma", "Shalya Tantra", "Shalakya Tantra", "Prasuti Tantra & Stree Roga", "Kaumarabhritya", "Dravyaguna", "Rasashastra & Bhaishajya Kalpana", "Agada Tantra", "Swasthavritta",
  "Homoeopathy Materia Medica", "Homoeopathic Repertory", "Unani Medicine", "Yoga & Naturopathy",
  // Allied health
  "Medical Laboratory Technology", "Radiology & Imaging Technology", "MRI Technology", "CT Technology", "Operation Theatre Technology", "Dialysis Technology", "Optometry", "Perfusion Technology",
  "Respiratory Therapy", "Emergency & Trauma Care Technology", "Musculoskeletal & Sports Physiotherapy", "Neurological Physiotherapy", "Cardiopulmonary Physiotherapy", "Paediatric Physiotherapy",
  "Occupational Therapy", "Speech-Language Pathology", "Medical Records & Health Information Management", "Hospital Management",
  // Pharmacy
  "Pharmaceutics", "Pharmaceutical Chemistry", "Pharmacognosy", "Pharmacy Practice", "Clinical Pharmacy", "Industrial Pharmacy", "Quality Assurance",
  // Management and commerce
  "Human Resource Management", "Finance", "Marketing", "Operations Management", "Healthcare Management", "Accounting & Finance", "Taxation", "Banking & Insurance", "Hospital & Health Care Administration",
  // Engineering, science and others
  "Mechanical Engineering", "Electrical & Electronics Engineering", "Electronics & Communication Engineering", "Information Technology", "Instrumentation Engineering", "Physics", "Mathematics",
  "Zoology", "Statistics", "Food Science & Technology", "Nutrition", "Psychology", "Social Work", "Library & Information Science", "Physical Education", "Journalism & Mass Communication",
];

export const UNIVERSITIES = [
  // Kerala
  "Kerala Veterinary and Animal Sciences University", "Kerala University of Fisheries and Ocean Studies", "Sree Sankaracharya University of Sanskrit", "Central University of Kerala",
  "National University of Advanced Legal Studies (NUALS)", "Sree Narayana Guru Open University", "Kerala University of Digital Sciences, Innovation and Technology", "Kerala Kalamandalam",
  "Sree Chitra Tirunal Institute for Medical Sciences and Technology", "Indian Institute of Space Science and Technology (IIST)", "Indian Institute of Technology Palakkad",
  "National Institute of Technology Calicut", "Indian Institute of Management Kozhikode", "Kerala State Institute of Design",
  // National institutes and health universities
  "All India Institute of Medical Sciences (AIIMS)", "Jawaharlal Institute of Postgraduate Medical Education & Research (JIPMER)", "Postgraduate Institute of Medical Education & Research (PGIMER)",
  "National Institute of Mental Health and Neurosciences (NIMHANS)", "Christian Medical College, Vellore", "Rajiv Gandhi University of Health Sciences (RGUHS)", "Dr. NTR University of Health Sciences",
  "Maharashtra University of Health Sciences", "West Bengal University of Health Sciences", "Gujarat University", "Manipal Academy of Higher Education (MAHE)", "Dr. D. Y. Patil Vidyapeeth",
  "SRM Institute of Science and Technology", "Sri Ramachandra Institute of Higher Education and Research", "Saveetha Institute of Medical and Technical Sciences",
  "Vinayaka Mission's Research Foundation", "Bharath Institute of Higher Education and Research", "Datta Meghe Institute of Higher Education and Research", "Sri Balaji Vidyapeeth",
  "Jamia Hamdard", "Aligarh Muslim University", "Banaras Hindu University", "University of Delhi", "Jawaharlal Nehru University", "Indira Gandhi National Open University (IGNOU)",
  // Tamil Nadu, Karnataka, Andhra, Telangana, Maharashtra, West Bengal and others
  "Annamalai University", "Bharathiar University", "Bharathidasan University", "Anna University", "Alagappa University", "Manonmaniam Sundaranar University", "University of Mysore", "Bangalore University",
  "Osmania University", "Andhra University", "University of Hyderabad", "University of Mumbai", "Savitribai Phule Pune University", "University of Calcutta", "Jadavpur University",
  "Indian Institute of Technology Madras", "Indian Institute of Technology Bombay", "Indian Institute of Science (IISc)",
];

export const BOARDS = [
  "Kerala Higher Secondary (DHSE)", "Kerala Vocational Higher Secondary (VHSE)", "Directorate of Technical Education, Kerala", "International Baccalaureate (IB)", "Cambridge International (IGCSE / A Level)",
  "Assam", "Arunachal Pradesh", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Jharkhand", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Sikkim", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];

export const REGISTRATION_COUNCILS = [
  "National Medical Commission (NMC)", "Medical Council of India (MCI)", "Indian Nursing Council (INC)", "Kerala Nurses and Midwives Council", "Pharmacy Council of India (PCI)",
  "Kerala State Pharmacy Council", "Dental Council of India (DCI)", "Rehabilitation Council of India (RCI)", "National Commission for Indian System of Medicine (NCISM)",
  "National Commission for Homoeopathy (NCH)", "National Commission for Allied and Healthcare Professions (NCAHP)", "Veterinary Council of India",
];
