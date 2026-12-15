#import <Foundation/Foundation.h>
#import <CoreServices/CoreServices.h>
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 2) return 2;
        NSString *term = [NSString stringWithUTF8String:argv[1]];
        if (!term || term.length > 800) return 2;
        CFStringRef definition = DCSCopyTextDefinition(NULL, (__bridge CFStringRef)term, CFRangeMake(0, term.length));
        if (definition) {
            NSString *text = CFBridgingRelease(definition);
            fputs(text.UTF8String, stdout);
        }
    }
    return 0;
}
