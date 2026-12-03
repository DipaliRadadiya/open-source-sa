<?php

// Web Configuration: an application's own vhost, edited by hand, with every version kept.
return [
    'errors' => [
        'test_failed' => 'वेब सर्वर के कॉन्फ़िगरेशन टेस्ट ने यह बदलाव ठुकरा दिया, इसलिए कुछ भी सेव नहीं हुआ। उसका संदेश नीचे है।',
        'revision_files_gone' => 'इस वर्ज़न की फ़ाइलें अब साइट का हिस्सा नहीं हैं (जैसे उसका सर्टिफ़िकेट बदल गया), इसलिए इसे वापस नहीं लाया जा सकता।',
        'unreadable' => 'साइट का मौजूदा vhost पढ़ा नहीं जा सका, इसलिए कुछ नहीं बदला गया।',
        'unknown_file' => 'यहाँ सिर्फ़ इस एप्लिकेशन की अपनी vhost फ़ाइलें बदली जा सकती हैं।',
        'empty_file' => ':file खाली नहीं हो सकती।',
        'busy' => 'vhost का एक और बदलाव चल रहा है। थोड़ी देर में फिर कोशिश करें।',
        'current_revision' => 'मौजूदा वर्ज़न डिलीट नहीं किया जा सकता।',
        'no_vhost' => 'इस सर्वर पर इस एप्लिकेशन का अभी कोई vhost नहीं है।',
    ],
    'refused' => [
        'load_module' => ':file लाइन :line: यहाँ वेब सर्वर मॉड्यूल लोड करने की अनुमति नहीं है (:text)।',
        'include' => ':file लाइन :line: यहाँ दूसरी फ़ाइलें जोड़ने की अनुमति नहीं है (:text)।',
        'scripting' => ':file लाइन :line: यहाँ एम्बेडेड स्क्रिप्ट की अनुमति नहीं है (:text)।',
        'piped_log' => ':file लाइन :line: कमांड चलाने वाला लॉग नहीं चलेगा (:text)।',
        'log_path' => ':file लाइन :line: लॉग सिर्फ़ इस साइट के लॉग फ़ोल्डर में लिखे जा सकते हैं (:text)।',
        'outside_home' => ':file लाइन :line: यह पाथ साइट के होम फ़ोल्डर से बाहर है (:text)।',
        'temp_path' => ':file लाइन :line: वेब सर्वर के टेम्प फ़ोल्डर बदलने की अनुमति नहीं है (:text)।',
        'socket' => ':file लाइन :line: इस साइट के लिए सिर्फ़ पैनल का अपना सॉकेट इस्तेमाल हो सकता है (:text)।',
        'php_value' => ':file लाइन :line: PHP सेटिंग्स PHP Settings पेज पर बदलें (:text)।',
        'certificate_path' => ':file लाइन :line: सर्टिफ़िकेट /etc/letsencrypt या /etc/ssl से होने चाहिए (:text)।',
        'directive' => ':file लाइन :line: यह सेटिंग यहाँ नहीं बदली जा सकती (:text)।',
    ],
    'sources' => [
        'user' => 'सेव किया',
        'restore' => 'वापस लाया गया',
        'reset' => 'डिफ़ॉल्ट पर रीसेट',
        'panel' => 'पैनल ने बदला',
        'outside' => 'पैनल के बाहर बदला',
        'initial' => 'पहला वर्ज़न',
    ],
    'files' => [
        'main' => 'मुख्य',
        'https' => 'HTTPS',
    ],
];
