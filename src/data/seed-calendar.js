import {
  CALENDAR_CATEGORIES,
  WEEKEND_SUBTYPES,
  CALENDAR_TRACKS,
  autoInferVihMetaFromTitle
} from '../domain/calendar-meta.js';

export {
  CALENDAR_CATEGORIES,
  WEEKEND_SUBTYPES,
  CALENDAR_TRACKS,
  autoInferVihMetaFromTitle
};

const MASTER_CALENDAR_SEED = {
  holidays: [
  {
    "date": "2026-12-25",
    "name": "Juledag"
  },
  {
    "date": "2026-12-26",
    "name": "2. juledag"
  },
  {
    "date": "2027-01-01",
    "name": "Nytårsdag"
  },
  {
    "date": "2027-03-25",
    "name": "Skærtorsdag"
  },
  {
    "date": "2027-03-26",
    "name": "Langfredag"
  },
  {
    "date": "2027-03-28",
    "name": "Påskedag"
  },
  {
    "date": "2027-03-29",
    "name": "2. påskedag"
  },
  {
    "date": "2027-05-06",
    "name": "Kristi Himmelfartsdag"
  },
  {
    "date": "2027-05-16",
    "name": "Pinsedag"
  },
  {
    "date": "2027-05-17",
    "name": "2. pinsedag"
  },
  {
    "date": "2027-12-25",
    "name": "Juledag"
  },
  {
    "date": "2027-12-26",
    "name": "2. juledag"
  },
  {
    "date": "2028-01-01",
    "name": "Nytårsdag"
  },
  {
    "date": "2028-04-13",
    "name": "Skærtorsdag"
  },
  {
    "date": "2028-04-14",
    "name": "Langfredag"
  },
  {
    "date": "2028-04-16",
    "name": "Påskedag"
  },
  {
    "date": "2028-04-17",
    "name": "2. påskedag"
  },
  {
    "date": "2028-05-25",
    "name": "Kristi Himmelfartsdag"
  },
  {
    "date": "2028-06-04",
    "name": "Pinsedag"
  },
  {
    "date": "2028-06-05",
    "name": "2. pinsedag"
  },
  {
    "date": "2028-12-25",
    "name": "Juledag"
  },
  {
    "date": "2028-12-26",
    "name": "2. juledag"
  },
  {
    "date": "2029-01-01",
    "name": "Nytårsdag"
  },
  {
    "date": "2029-03-29",
    "name": "Skærtorsdag"
  },
  {
    "date": "2029-03-30",
    "name": "Langfredag"
  },
  {
    "date": "2029-04-01",
    "name": "Påskedag"
  },
  {
    "date": "2029-04-02",
    "name": "2. påskedag"
  },
  {
    "date": "2029-05-10",
    "name": "Kristi Himmelfartsdag"
  },
  {
    "date": "2029-05-20",
    "name": "Pinsedag"
  },
  {
    "date": "2029-05-21",
    "name": "2. pinsedag"
  },
  {
    "date": "2029-12-25",
    "name": "Juledag"
  },
  {
    "date": "2029-12-26",
    "name": "2. juledag"
  },
  {
    "date": "2030-01-01",
    "name": "Nytårsdag"
  },
  {
    "date": "2030-04-18",
    "name": "Skærtorsdag"
  },
  {
    "date": "2030-04-19",
    "name": "Langfredag"
  },
  {
    "date": "2030-04-21",
    "name": "Påskedag"
  },
  {
    "date": "2030-04-22",
    "name": "2. påskedag"
  },
  {
    "date": "2030-05-30",
    "name": "Kristi Himmelfartsdag"
  },
  {
    "date": "2030-06-09",
    "name": "Pinsedag"
  },
  {
    "date": "2030-06-10",
    "name": "2. pinsedag"
  },
  {
    "date": "2030-12-25",
    "name": "Juledag"
  },
  {
    "date": "2030-12-26",
    "name": "2. juledag"
  }
],
  proposals: [
  {
    "id": "calprop-dans-scenen",
    "track": "vih",
    "title": "Dans på scenen",
    "category": "scene_kultur",
    "audience": "all",
    "targetWindow": "F2027 · April (Uge 14–16, helst torsdag aften)",
    "suggestedDate": "2027-04-01",
    "notes": "Fælles aften på scenen i Foredragssalen — tjek at VIES ikke bruger salen samme aften.",
    "createdBy": "LO",
    "updatedAt": "2026-12-23T08:00:00Z"
  },
  {
    "id": "calprop-teater-scenen",
    "track": "vih",
    "title": "Improteater på scenen",
    "category": "scene_kultur",
    "audience": "all",
    "targetWindow": "F2027 · Maj (Uge 19–20, torsdag aften)",
    "suggestedDate": "2027-05-20",
    "notes": "Improvisationsaften for hele højskolen.",
    "createdBy": "LO",
    "updatedAt": "2026-12-23T08:00:00Z"
  },
  {
    "id": "calprop-musik-scenen",
    "track": "vih",
    "title": "Musik på scenen",
    "category": "scene_kultur",
    "audience": "all",
    "targetWindow": "F2027 · Juni (Uge 23, torsdag aften før Folkemødet)",
    "suggestedDate": "2027-06-10",
    "notes": "Koncertaften med kompetencefaget Musik — bemærk VIES har Kontaktgruppeaften 10/6.",
    "createdBy": "LO",
    "updatedAt": "2026-12-23T08:00:00Z"
  }
],
  days: {
  "2026-08-04": {
    "vies": {
      "title": "Første skoledag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-05": {
    "vies": {
      "title": "Intro",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-06": {
    "vies": {
      "title": "Intro",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-07": {
    "vies": {
      "title": "BPS-Introweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-08": {
    "vies": {
      "title": "Intro BPS-Introweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-09": {
    "vih": {
      "title": "Ankomst / Arrival",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "BPS-Introweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-10": {
    "vies": {
      "title": "Intro",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-11": {
    "vies": {
      "title": "Speeddating",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-13": {
    "vies": {
      "title": "Valg af valgfag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-14": {
    "vih": {
      "title": "Introweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-15": {
    "vih": {
      "title": "Introweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-18": {
    "vies": {
      "title": "Speeddating",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-20": {
    "vies": {
      "title": "Valgfagsblok starter",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-21": {
    "vih": {
      "title": "Introfest",
      "category": "weekend",
      "weekendType": "introfest",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-24": {
    "vies": {
      "title": "Analog uge, tema",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-26": {
    "vies": {
      "title": "Bålsang og snobrød",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-27": {
    "vih": {
      "title": "Dans på scenen",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Tour de chambre",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-28": {
    "vih": {
      "title": "Åben weekend med cafe",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Fjordens dag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-08-29": {
    "vih": {
      "title": "Åben weekend med cafe",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-01": {
    "vies": {
      "title": "K-dyst mix-fodbold",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-02": {
    "vies": {
      "title": "OL-tema",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-03": {
    "vies": {
      "title": "OL-tema",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-04": {
    "vih": {
      "title": "Restitutionsweekend - PF-møde",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-05": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-06": {
    "vih": {
      "title": "Restitutionsweekend - NYE ELEVER",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-07": {
    "vies": {
      "title": "Mini-Vejle stævne kl. 08.00-12.25",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-09": {
    "vies": {
      "title": "K-dyst tovtrækning",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-10": {
    "vies": {
      "title": "Dreng-/pigeaften",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-11": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forældrebesøg 14.30-18.00.",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-12": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-13": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-14": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-15": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-16": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "EIS-Fodboldstævne",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-17": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-18": {
    "vih": {
      "title": "VIH eller Rejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Opstart DHO Drengehørm",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-19": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Drengehørm",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-20": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Drengehørm",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-21": {
    "vih": {
      "title": "Elever møder til frokost",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "DHO",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-22": {
    "vies": {
      "title": "DHO",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-23": {
    "vies": {
      "title": "DHO (aflevering kl. 15.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-24": {
    "vih": {
      "title": "Weekendarrangement - Sensommerseminar",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forberedelses af mundtlig forsvar",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-25": {
    "vih": {
      "title": "Weekendarrangement - Sensommerseminar",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forsvar af DHO Tøse-mødre-weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-26": {
    "vih": {
      "title": "Weekendarrangement - Sensommerseminar",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Tøse-mødre-weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-27": {
    "vies": {
      "title": "Tøse-mødre-weekend Efterskolernes dag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-28": {
    "vies": {
      "title": "Yoga og Afspæninding 10.00-12.25",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-29": {
    "vih": {
      "title": "Fælles Hovedrengøring",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Fælles hovedrengøring på VIH/VIES",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-09-30": {
    "vies": {
      "title": "Elevrådet arrangerer K-dyst tegning",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-01": {
    "vih": {
      "title": "Familiedag",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-02": {
    "vih": {
      "title": "Restitutionsweekend - PF-møde",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-03": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-04": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-05": {
    "vih": {
      "title": "Værelsesskifte",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-07": {
    "vih": {
      "title": "Kompetencedage",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Adventurerace 07.30-12.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-08": {
    "vih": {
      "title": "Kompetencedage",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "K-dyst hockey",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-09": {
    "vih": {
      "title": "Weekendarrangement (Venner)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forældresamtaler",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-10": {
    "vih": {
      "title": "Weekendarrangement (Venner)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-11": {
    "vih": {
      "title": "Weekendarrangement (Venner)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-12": {
    "vih": {
      "title": "Frivillighedsuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Efterårsferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-13": {
    "vih": {
      "title": "Frivillighedsuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Efterårsferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-14": {
    "vih": {
      "title": "Frivillighedsuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Efterårsferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-15": {
    "vih": {
      "title": "Frivillighedsuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Efterårsferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-16": {
    "vih": {
      "title": "Frivillighedsuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Efterårsferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-17": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-18": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Eleverne møder ind efter kl. 20.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-19": {
    "vih": {
      "title": "Knæk Cancer",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "K-dyst volleyball",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-20": {
    "vih": {
      "title": "Knæk Cancer",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-21": {
    "vih": {
      "title": "Knæk Cancer",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-22": {
    "vih": {
      "title": "Knæk Cancer",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-23": {
    "vih": {
      "title": "Knæk Cancer",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-24": {
    "vih": {
      "title": "Aktivitetsweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-25": {
    "vih": {
      "title": "Aktivitetsweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-27": {
    "vies": {
      "title": "Brobygning Businessklasser",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-28": {
    "vies": {
      "title": "Brobygning Businessklasser",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-29": {
    "vih": {
      "title": "Teater på scenen / Årsmøde FFD",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Brobygning Businessklasser Design & Tek. på VTG",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-30": {
    "vih": {
      "title": "Åben weekend. Årsmøde FFD",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-10-31": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-03": {
    "vies": {
      "title": "Værelsesbytte K-dyst høvdingebold",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-06": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-07": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-08": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-09": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-10": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Performancedage",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-11": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Performancedage",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-12": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Performancedage",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-13": {
    "vih": {
      "title": "La Santa",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Performancedage Forestilling for forældre Forlænget weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-14": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-15": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-16": {
    "vih": {
      "title": "Elever møder til frokost - PF-møde",
      "category": "personale",
      "weekendType": "",
      "status": "confirmed",
      "audience": "staff",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Eleverne møder ind til undervisning kl. 11.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-20": {
    "vih": {
      "title": "Weekendarrangement (Elevforeningen)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-21": {
    "vih": {
      "title": "Weekendarrangement (Elevforeningen)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-22": {
    "vih": {
      "title": "Weekendarrangement (Elevforeningen)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-24": {
    "vih": {
      "title": "Bedsteforældre på besøg",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Tur i biffen",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-26": {
    "vih": {
      "title": "Musik på scenen",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-27": {
    "vies": {
      "title": "BPS-Juleweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-28": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "BPS-Juleweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-29": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "BPS-Juleweekend Juletur",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-11-30": {
    "vih": {
      "title": "Kompetencefag",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-01": {
    "vih": {
      "title": "Kompetencefag",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-02": {
    "vih": {
      "title": "Forræder",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-03": {
    "vih": {
      "title": "Forræder",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Julemøde med forældre kl. 15-18",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-04": {
    "vih": {
      "title": "Forræder - Julefrokost ansatte",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forlænget weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-05": {
    "vih": {
      "title": "Åben weekend - Styrkeløftstævne",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-06": {
    "vih": {
      "title": "Åben weekend",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Eleverne møder ind efter kl. 20",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-08": {
    "vies": {
      "title": "EIS-Indestævne",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-11": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-12": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-13": {
    "vih": {
      "title": "Sidste weekend - Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-14": {
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-15": {
    "vih": {
      "title": "Galla & fest",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-16": {
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-17": {
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-18": {
    "vies": {
      "title": "Playitas",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-19": {
    "vih": {
      "title": "Farvel og god jul",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2026-12-22": {
    "vies": {
      "title": "Juleferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-06": {
    "vih": {
      "title": "Ankomst / Arrival",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-08": {
    "vih": {
      "title": "Introweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Nytårsmøde, workshop, Nytårskur",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-09": {
    "vih": {
      "title": "Introweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-10": {
    "vih": {
      "title": "Introweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Eleverne møder ind efter kl. 20.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-11": {
    "vies": {
      "title": "VIES-champ dart: piger",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-12": {
    "vies": {
      "title": "VIES-champ dart: drenge",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-15": {
    "vih": {
      "title": "Introfest",
      "category": "weekend",
      "weekendType": "introfest",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-18": {
    "vies": {
      "title": "VIES-champ dart: piger",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-19": {
    "vies": {
      "title": "VIES-champ dart: drenge",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-20": {
    "vies": {
      "title": "Efterskolernes eftermiddag (16-18.15)",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-22": {
    "vih": {
      "title": "Åben weekend med cafe",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Bryllupsweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-23": {
    "vih": {
      "title": "Åben weekend med cafe. Over stok og sten",
      "category": "weekend",
      "weekendType": "aaben_weekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Bryllupsweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-24": {
    "vies": {
      "title": "Bryllupsweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-27": {
    "vies": {
      "title": "K-dyst tovtræknng",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-28": {
    "vih": {
      "title": "Live fra - evt lærerne i buffermodul",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-01-30": {
    "vih": {
      "title": "Aktivitetsweekend",
      "category": "weekend",
      "weekendType": "aktivitetsweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-01": {
    "vih": {
      "title": "Performanceuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "VRO K-dyst høvdingebold med udklædning",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-02": {
    "vies": {
      "title": "VRO",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-03": {
    "vih": {
      "title": "Performanceuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "VRO",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-04": {
    "vih": {
      "title": "Performanceuge",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Aflevering af VRO",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-05": {
    "vih": {
      "title": "Performanceuge + Cafe",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-06": {
    "vih": {
      "title": "Fredericia + Danmarksindsamlingen?",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-08": {
    "vies": {
      "title": "Fastelavn",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-12": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forældrekaffe kl. 15-17",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-13": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-14": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-15": {
    "vies": {
      "title": "Vinterferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-16": {
    "vies": {
      "title": "Vinterferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-17": {
    "vies": {
      "title": "Vinterferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-18": {
    "vih": {
      "title": "Live fra",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Vinterferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-19": {
    "vies": {
      "title": "Vinterferie",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-20": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-21": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Eleverne møder ind efter kl. 20.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-24": {
    "vih": {
      "title": "Kompetencedag",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-25": {
    "vih": {
      "title": "U-Days",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-26": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Hyggeweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-27": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Hyggeweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-02-28": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Hyggeweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-01": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-02": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Værelsesbytte K-dyst volleyball",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-03": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-04": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-05": {
    "vih": {
      "title": "Rejseuge",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-06": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-07": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-08": {
    "vih": {
      "title": "Restitutionsweekend - Teamdyst - PF-møde",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-12": {
    "vih": {
      "title": "Evt.søskendedag",
      "category": "faellesskab",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Løbe-DM, 5 og 10 km",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-13": {
    "vih": {
      "title": "Evt.søskendedag",
      "category": "faellesskab",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-16": {
    "vies": {
      "title": "Træning Forum Horsens Chilismagning",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-18": {
    "vih": {
      "title": "Live fra - Forårsmødet - FFD",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Samf. A+B: Rollespil",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-19": {
    "vih": {
      "title": "Weekendarrangement Forårsmødet - FFD",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-20": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-21": {
    "vih": {
      "title": "Weekendarrangement",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Palmesøndag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-22": {
    "vih": {
      "title": "Temadage",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-23": {
    "vih": {
      "title": "Temadage",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Træning til Forum Horsens",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-24": {
    "vih": {
      "title": "Temadage",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-25": {
    "vih": {
      "title": "Skærtorsdag",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Skærtorsdag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-26": {
    "vih": {
      "title": "Langfredag",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Lang Fredag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-28": {
    "vies": {
      "title": "Påskedag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-03-29": {
    "vih": {
      "title": "2. Påskedag - Teamdyst",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "2. Påskedag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-02": {
    "vies": {
      "title": "Musikvideoweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-03": {
    "vies": {
      "title": "Musikvideoweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-04": {
    "vies": {
      "title": "Musikvideoweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-05": {
    "vies": {
      "title": "Fagdag: Business-tværfaglig",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-07": {
    "vih": {
      "title": "DM i skills",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Træningsdag Forum Horsens",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-08": {
    "vih": {
      "title": "DM i skills",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Forum Horsens",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-09": {
    "vih": {
      "title": "DM i skills Weekendarrangement (ven)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-10": {
    "vih": {
      "title": "Weekendarrangement (ven)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-11": {
    "vih": {
      "title": "Weekendarrangement (ven)",
      "category": "weekend",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-12": {
    "vies": {
      "title": "Fagdag Matematik",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-14": {
    "vies": {
      "title": "EIS-håndboldstævne DM Efterskoletrail og MTB",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-15": {
    "vih": {
      "title": "Live fra",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "K-dyst Battle",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-16": {
    "vies": {
      "title": "Skolefoto Kommende elevers aften",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-17": {
    "vih": {
      "title": "Evt. Styrkeløftstævne",
      "category": "fagdag",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-19": {
    "vies": {
      "title": "Fagdag Business-tværfaglig",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-20": {
    "vih": {
      "title": "Fælles arbejdsdag/rengøring",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Skolernes hovedrengøringsdag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-22": {
    "vih": {
      "title": "Familiedag - Hovedrengøring",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-23": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Søskende weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-24": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Søskende weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-25": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Søskende weekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-26": {
    "vies": {
      "title": "Fagdag Business, virksomhedsøkonomi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-27": {
    "vih": {
      "title": "Højskoledag (Idrætsmøde)",
      "category": "personale",
      "weekendType": "",
      "status": "confirmed",
      "audience": "staff",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "kursus": {
      "title": "Højskoledag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-28": {
    "vih": {
      "title": "Idrætsmøde Aalborg",
      "category": "personale",
      "weekendType": "",
      "status": "confirmed",
      "audience": "staff",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-04-29": {
    "vih": {
      "title": "Live fra",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-03": {
    "vih": {
      "title": "5. klassesarr. forb.",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Fagdag Business, virksomhedsøkonomi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-04": {
    "vih": {
      "title": "5. klassesarr. + Højskoleaften",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-05": {
    "vih": {
      "title": "IDRÆTSDAG 1/2",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Bedsteforældredag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-06": {
    "vih": {
      "title": "Gensynsweekend / Kristi Himmelfart",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Kristi Himmelfart",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-07": {
    "vih": {
      "title": "Gensynsweekend",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Højskolens Gensynsweekend",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-08": {
    "vih": {
      "title": "Gensynsweekend",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-09": {
    "vies": {
      "title": "Eleverne møder ind efter kl. 20.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-10": {
    "vies": {
      "title": "Fagdag Business, virksomhedsøkonomi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-12": {
    "vies": {
      "title": "ES DM håndbold/fodbold Skole-OL, atletik",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-13": {
    "vies": {
      "title": "ES DM håndbold/fodbold Skole-OL, atletik",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-14": {
    "vih": {
      "title": "Sort Fjord (hemmelig)",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "ES DM håndbold/fodbold Skole-OL, atletik",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-15": {
    "vih": {
      "title": "Sort Fjord (hemmelig)",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-16": {
    "vih": {
      "title": "Sort Fjord (hemmelig)",
      "category": "faellesskab",
      "weekendType": "weekendarrangement",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Pinsedag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-17": {
    "vih": {
      "title": "2. Pinsedag - Teamdyst",
      "category": "faellesskab",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "2. Pinsedag Eleverne møder ind efter kl. 20.00",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-22": {
    "vih": {
      "title": "Courage to Care",
      "category": "scene_kultur",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-26": {
    "vies": {
      "title": "EIS-Vejlestævne",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-27": {
    "vih": {
      "title": "Kompetencedage / friluft på tur",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-30": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-05-31": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Linjeafslutning",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-01": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-02": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-03": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Galla",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-04": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-05": {
    "vih": {
      "title": "Adventurerejse",
      "category": "rejse_tema",
      "weekendType": "rejseweekend",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Grundlovsdag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-06": {
    "vih": {
      "title": "Restitutionsweekend",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-07": {
    "vih": {
      "title": "Restitutionsweekend - PF-møde",
      "category": "weekend",
      "weekendType": "restitution",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Første mundtlige prøvedag",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-09": {
    "vih": {
      "title": "Idræt 1 / 2 -dag",
      "category": "fagdag",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-10": {
    "vies": {
      "title": "Kontaktgruppe aften",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-16": {
    "vih": {
      "title": "Folkemøde",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-17": {
    "vih": {
      "title": "Folkemøde",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Poolparty",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-18": {
    "vih": {
      "title": "Folkemøde",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Nostalgi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-19": {
    "vih": {
      "title": "Folkemøde",
      "category": "rejse_tema",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Nostalgi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-20": {
    "vies": {
      "title": "Nostalgi",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-22": {
    "vies": {
      "title": "Mundtlige prøver, sidste dag Nedpakning af værelser",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-23": {
    "vih": {
      "title": "Evt. Galla",
      "category": "faellesskab",
      "weekendType": "",
      "status": "tentative",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    },
    "vies": {
      "title": "Ud af huset",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-24": {
    "vies": {
      "title": "Ud af huset",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-25": {
    "vies": {
      "title": "Translokation 14-16",
      "status": "confirmed",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-26": {
    "vih": {
      "title": "Outro",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  },
  "2027-06-27": {
    "vih": {
      "title": "Sidste dag / Last day",
      "category": "hus_praktisk",
      "weekendType": "",
      "status": "confirmed",
      "audience": "all",
      "time": "",
      "notes": "",
      "viggo": {
        "synced": false,
        "sig": "",
        "by": "",
        "at": ""
      },
      "updatedAt": "2026-12-23T08:00:00Z"
    }
  }
}
};

export function createInitialMasterCalendar() {
  return JSON.parse(JSON.stringify(MASTER_CALENDAR_SEED));
}
