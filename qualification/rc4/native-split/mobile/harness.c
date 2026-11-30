#include "bare-kit.h"
#include <jni.h>
static bare_worklet_t *active = NULL;
JNIEXPORT jint JNICALL Java_com_utexo_wdksplitqualification_MainActivity_startWorklet(JNIEnv *env,jobject activity,jbyteArray bundle,jstring settings){
 if(active)return -99;
 JavaVM *vm; (*env)->GetJavaVM(env,&vm);
 bare_worklet_options_t options={0};options.platform.android.jvm=vm;options.platform.android.context=activity;
 int result=bare_worklet_create(&options,&active);if(result)return result;
 jbyte *bytes=(*env)->GetByteArrayElements(env,bundle,NULL);jsize length=(*env)->GetArrayLength(env,bundle);
 const char *json=(*env)->GetStringUTFChars(env,settings,NULL);const char *argv[]={json};
 result=bare_worklet_start(active,"/qualification.bundle",bytes,(size_t)length,1,argv);
 (*env)->ReleaseStringUTFChars(env,settings,json);(*env)->ReleaseByteArrayElements(env,bundle,bytes,JNI_ABORT);return result;
}
