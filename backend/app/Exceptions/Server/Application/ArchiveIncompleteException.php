<?php

namespace App\Exceptions\Server\Application;

/**
 * An extract unpacked completely but could not move every file into place: unlike any other failed
 * archive job, some of its files may already be in the target folder.
 */
class ArchiveIncompleteException extends FileOperationException {}
