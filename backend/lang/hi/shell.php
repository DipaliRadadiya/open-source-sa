<?php

/*
 * Human labels for the login shells a system user can be given. The stored
 * value is the binary path `usermod -s` needs; these are what the panel shows
 * instead, because "/usr/sbin/nologin" does not tell a non-sysadmin that they
 * are turning login off.
 */

return [
    'bash' => [
        'title' => 'पूर्ण शेल एक्सेस (bash)',
        'description' => 'लॉगिन कर सकता है और फ़ाइलें अपलोड कर सकता है। ज़्यादातर उपयोगकर्ताओं के लिए सबसे अच्छा।',
    ],
    'sh' => [
        'title' => 'बुनियादी शेल (sh)',
        'description' => 'लॉगिन कर सकता है और फ़ाइलें अपलोड कर सकता है, पर कमांड टाइप करना कम सुविधाजनक है। bash का उपयोग करें।',
    ],
    'zsh' => [
        'title' => 'पूर्ण शेल एक्सेस (zsh)',
        'description' => 'bash जैसा ही काम करता है। केवल तभी चुनें जब आप zsh पसंद करते हों।',
    ],
    'nologin' => [
        'title' => 'लॉगिन नहीं',
        'description' => 'न लॉगिन कर सकता है, न फ़ाइलें अपलोड कर सकता है। वेबसाइट चलती रहती है। सबसे सुरक्षित विकल्प।',
    ],
    'false' => [
        'title' => 'लॉगिन नहीं (पुराना)',
        'description' => '“लॉगिन नहीं” जैसा ही काम करता है। पुराने सर्वरों के लिए रखा गया।',
    ],
];
