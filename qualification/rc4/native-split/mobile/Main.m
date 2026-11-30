#import <UIKit/UIKit.h>
#import "bare-kit.h"
static bare_worklet_t *worklet;
@interface SceneDelegate : UIResponder <UIWindowSceneDelegate>
@property(strong,nonatomic)UIWindow *window;
@property(strong,nonatomic)UILabel *label;
@property(strong,nonatomic)NSString *receipt;
@end
@implementation SceneDelegate
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
 self.window=[[UIWindow alloc]initWithWindowScene:(UIWindowScene *)scene];UIViewController *controller=[UIViewController new];controller.view.backgroundColor=UIColor.systemBackgroundColor;
 self.label=[[UILabel alloc]initWithFrame:CGRectMake(24,100,340,600)];self.label.numberOfLines=0;self.label.font=[UIFont systemFontOfSize:19];[controller.view addSubview:self.label];self.window.rootViewController=controller;[self.window makeKeyAndVisible];
 NSError *error=nil;NSString *root=[[NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject stringByResolvingSymlinksInPath] stringByStandardizingPath];
 self.receipt=[root stringByAppendingPathComponent:@"receipt.json"];NSData *previousData=[NSData dataWithContentsOfFile:self.receipt];NSDictionary *previous=previousData?[NSJSONSerialization JSONObjectWithData:previousData options:0 error:nil]:nil;[[NSFileManager defaultManager]removeItemAtPath:self.receipt error:nil];
 NSData *settingsData=[NSData dataWithContentsOfFile:[[NSBundle mainBundle]pathForResource:@"settings" ofType:@"json"]];NSMutableDictionary *settings=[[NSJSONSerialization JSONObjectWithData:settingsData options:NSJSONReadingMutableContainers error:&error] mutableCopy];
 if([previous[@"result"] isEqual:@"PASS"]){settings[@"restart"]=@YES;settings[@"previousReceipt"]=previous;}
 settings[@"dataDir"]=root;settings[@"iosNativeFrameworkDir"]=[[[NSBundle mainBundle]privateFrameworksPath]stringByResolvingSymlinksInPath];
 NSData *json=[NSJSONSerialization dataWithJSONObject:settings options:0 error:&error];NSString *arguments=[[NSString alloc]initWithData:json encoding:NSUTF8StringEncoding];const char *argv[]={arguments.UTF8String};
 NSData *bundle=[NSData dataWithContentsOfFile:[[NSBundle mainBundle]pathForResource:@"qualification" ofType:@"bundle"]];int result=bare_worklet_create(NULL,&worklet);if(!result)result=bare_worklet_start(worklet,"/qualification.bundle",bundle.bytes,bundle.length,1,argv);
 self.label.text=[NSString stringWithFormat:@"WDK split packages\nRelease acceptance\nStarting: %d",result];[self performSelector:@selector(poll) withObject:nil afterDelay:0.5];
}
- (void)poll {
 NSData *data=[NSData dataWithContentsOfFile:self.receipt];NSDictionary *result=data?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
 if(result){self.label.text=[NSString stringWithFormat:@"WDK split packages\nRelease acceptance\n\n%@\n%@\n%@\n%@",result[@"phase"],result[@"result"]?:@"",result[@"target"]?:@"",result[@"error"]?:@""];if(result[@"result"]){NSLog(@"WDKSplitReceipt %@",[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding]);return;}}
 [self performSelector:@selector(poll) withObject:nil afterDelay:0.5];
}
@end
@interface AppDelegate:UIResponder<UIApplicationDelegate>@end
@implementation AppDelegate
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options{return YES;}
@end
int main(int argc,char *argv[]){@autoreleasepool{return UIApplicationMain(argc,argv,nil,NSStringFromClass([AppDelegate class]));}}
